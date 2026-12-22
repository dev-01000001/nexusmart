package service

import (
	"context"
	"fmt"
	"log/slog"
	"net"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/nexusmart/core/services/notification/internal/store"
	"github.com/nexusmart/core/services/notification/internal/userclient"
)

// siteOrderPath is the buyer order detail route served on a shop site host.
const siteOrderPath = "/orders/"

const defaultSiteLookupTimeout = 2 * time.Second

// hostnamePattern accepts lowercase DNS hostnames with at least one dot (e.g. "bach-dang.nexusmart.vn").
var hostnamePattern = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$`)

// subdomainLabelPattern accepts a single lowercase DNS label (1..63 chars, no dots).
var subdomainLabelPattern = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$`)

// SiteLinkConfig controls how absolute order links to shop sites are built.
type SiteLinkConfig struct {
	// Scheme is "https" (default) or "http" (local dev).
	Scheme string
	// Port is appended to the site host when non-empty (local dev, e.g. "3300").
	Port string
	// RootDomain is the platform site root domain (SITE_ROOT_DOMAIN, e.g. "nexusmart.localhost"
	// or "nexusmartai.store") combined with the shop's subdomain into "<subdomain>.<RootDomain>".
	RootDomain string
	// LookupTimeout bounds the UserService site lookup; defaults to 2s.
	LookupTimeout time.Duration
}

// Option customizes a NotificationService.
type Option func(*NotificationService)

// WithSiteLinks enables absolute order links on the platform site host (<subdomain>.<RootDomain>)
// where the order was placed. Web middleware 308-redirects to a verified custom primary domain when
// active, while web's notification link trust boundary always accepts platform subdomain hosts.
// Without it (or when the order has no PUBLISHED site) order notifications carry no link.
func WithSiteLinks(resolver userclient.SiteResolver, cfg SiteLinkConfig) Option {
	return func(s *NotificationService) {
		scheme := strings.ToLower(strings.TrimSpace(cfg.Scheme))
		if scheme != "http" {
			scheme = "https"
		}
		port := strings.TrimSpace(cfg.Port)
		if n, err := strconv.Atoi(port); err != nil || n <= 0 || n > 65535 {
			port = ""
		}
		rootDomain := strings.Trim(strings.ToLower(strings.TrimSpace(cfg.RootDomain)), ".")
		if h, _, err := net.SplitHostPort(rootDomain); err == nil {
			rootDomain = strings.Trim(h, ".")
		}
		timeout := cfg.LookupTimeout
		if timeout <= 0 {
			timeout = defaultSiteLookupTimeout
		}
		s.siteResolver = resolver
		s.siteLinks = SiteLinkConfig{Scheme: scheme, Port: port, RootDomain: rootDomain, LookupTimeout: timeout}
	}
}

// platformHost combines a single-label shop subdomain with RootDomain ("<subdomain>.<RootDomain>").
func (c SiteLinkConfig) platformHost(subdomain string) string {
	sub := strings.ToLower(strings.TrimSpace(subdomain))
	root := strings.Trim(strings.ToLower(strings.TrimSpace(c.RootDomain)), ".")
	if sub == "" || root == "" || !subdomainLabelPattern.MatchString(sub) {
		return ""
	}
	host := sub + "." + root
	if !hostnamePattern.MatchString(host) {
		return ""
	}
	return host
}

// siteOrderURL builds "<scheme>://<host>[:port]/orders/<orderID>" or "" when host/order are unusable.
func (c SiteLinkConfig) siteOrderURL(host, orderID string) string {
	return c.sitePathURL(host, siteOrderPath, orderID)
}

// siteOrdersListURL builds "<scheme>://<host>[:port]/orders" for checkout-group payment notices.
func (c SiteLinkConfig) siteOrdersListURL(host string) string {
	return c.sitePathURL(host, strings.TrimSuffix(siteOrderPath, "/"), "")
}

// isVerifiedPlatformSiteHost checks that host is a single-label shop subdomain under c.RootDomain
// ("<subdomain>.<RootDomain>"). Arbitrary external hosts, the bare root domain, multi-level hosts,
// and malformed/URI-like values are rejected so password-reset emails can never point to an
// untrusted host.
func (c SiteLinkConfig) isVerifiedPlatformSiteHost(host string) (string, bool) {
	root := strings.Trim(strings.ToLower(strings.TrimSpace(c.RootDomain)), ".")
	if root == "" {
		return "", false
	}
	h := strings.ToLower(strings.TrimSpace(host))
	if h == "" || strings.ContainsAny(h, "/?#@\\") {
		return "", false
	}
	if splitHost, _, err := net.SplitHostPort(h); err == nil {
		h = splitHost
	}
	h = strings.TrimSuffix(h, ".")
	suffix := "." + root
	if !strings.HasSuffix(h, suffix) {
		return "", false
	}
	sub := strings.TrimSuffix(h, suffix)
	if !subdomainLabelPattern.MatchString(sub) {
		return "", false
	}
	full := c.platformHost(sub)
	if full == "" {
		return "", false
	}
	return full, true
}

// resetPasswordURL builds the password-reset link on siteHost when siteHost is a verified
// platform site host (<subdomain>.<RootDomain>), falling back to webBaseURL otherwise (UC-B11).
func (c SiteLinkConfig) resetPasswordURL(siteHost, webBaseURL, token string) string {
	escaped := url.QueryEscape(strings.TrimSpace(token))
	if host, ok := c.isVerifiedPlatformSiteHost(siteHost); ok {
		if base := c.sitePathURL(host, "/reset-password", ""); base != "" {
			return base + "?token=" + escaped
		}
	}
	return fmt.Sprintf("%s/reset-password?token=%s", strings.TrimRight(webBaseURL, "/"), escaped)
}

func (c SiteLinkConfig) sitePathURL(host, basePath, orderID string) string {
	host = strings.ToLower(strings.TrimSpace(host))
	orderID = strings.TrimSpace(orderID)
	if host == "" {
		return ""
	}
	if basePath == siteOrderPath && orderID == "" {
		return ""
	}
	if strings.ContainsAny(orderID, "/?#") {
		return ""
	}
	if h, _, err := net.SplitHostPort(host); err == nil {
		// primary_host is stored without a port; tolerate one but drop it in favor of config.
		host = h
	}
	if !hostnamePattern.MatchString(host) {
		return ""
	}
	if c.Port != "" {
		host = net.JoinHostPort(host, c.Port)
	}
	scheme := c.Scheme
	if scheme == "" {
		scheme = "https"
	}
	u := url.URL{Scheme: scheme, Host: host, Path: basePath + orderID}
	return u.String()
}

// resolveOrderURL returns the absolute order link on the site where the order was placed,
// or "" for MARKETPLACE/legacy orders, shops without a PUBLISHED site, or lookup failures.
// It preserves checkout_group_id resolution (single-shop group -> sub-order detail, multi-shop
// or unseen checkout group -> "<site>/orders", never "/orders/<group_id>").
// Lookup errors are logged and never fail notification delivery.
func (s *NotificationService) resolveOrderURL(ctx context.Context, orderID, orderGroupID, storefrontShopID string) string {
	orderID = strings.TrimSpace(orderID)
	orderGroupID = strings.TrimSpace(orderGroupID)
	shopID := strings.TrimSpace(storefrontShopID)
	if s.siteResolver == nil || (orderID == "" && orderGroupID == "" && shopID == "") {
		return ""
	}
	if isAddressSurchargeRef(orderID, "") {
		orderID = "" // the reference of a surcharge payment has no order page
	}

	targetOrderID := ""
	listOnly := false

	// 1. Distinct order_id and order_group_id means the event already carries a real sub-order ID.
	if orderID != "" && orderGroupID != "" && orderID != orderGroupID {
		targetOrderID = orderID
		if shopID == "" {
			if part, found, err := s.repo.GetOrderParticipant(ctx, orderID); err == nil && found {
				shopID = strings.TrimSpace(part.StorefrontShopID)
			}
		}
	} else {
		// 2. If orderID matches a known sub-order participant directly, link straight to it.
		foundParticipant := false
		if orderID != "" {
			if part, found, err := s.repo.GetOrderParticipant(ctx, orderID); err == nil && found {
				foundParticipant = true
				targetOrderID = orderID
				if shopID == "" {
					shopID = strings.TrimSpace(part.StorefrontShopID)
				}
			}
		}
		if !foundParticipant {
			// 3. Look up sub-orders belonging to checkout_group_id (orderGroupID, or orderID when group ID is absent).
			groupLookup := orderGroupID
			if groupLookup == "" {
				groupLookup = orderID
			}
			var parts []store.OrderParticipant
			if groupLookup != "" {
				if listed, err := s.repo.ListOrderParticipantsByGroup(ctx, groupLookup); err == nil {
					parts = listed
				}
			}
			switch len(parts) {
			case 1:
				targetOrderID = parts[0].OrderID
				if shopID == "" {
					shopID = strings.TrimSpace(parts[0].StorefrontShopID)
				}
			case 0:
				// 4. Never emit /orders/<checkout_group_id> when orderID is missing or known to be checkout_group_id.
				if orderID == "" || (orderGroupID != "" && orderID == orderGroupID) {
					listOnly = true
				} else {
					targetOrderID = orderID
				}
			default:
				// Multi-shop checkout group: link to the site's order list rather than a 404 checkout_group_id URL.
				listOnly = true
				if shopID == "" {
					shopID = commonStorefrontShopID(parts)
				}
			}
		}
	}

	if shopID == "" {
		return ""
	}

	lookupCtx, cancel := context.WithTimeout(ctx, s.siteLinks.LookupTimeout)
	defer cancel()
	subdomain, err := s.siteResolver.GetSiteSubdomain(lookupCtx, shopID)
	if err != nil {
		s.logger.WarnContext(ctx, "failed to resolve site subdomain for order link",
			slog.String("order_id", orderID),
			slog.String("shop_id", shopID),
			slog.String("error", err.Error()),
		)
		return ""
	}
	host := s.siteLinks.platformHost(subdomain)
	if listOnly || targetOrderID == "" {
		return s.siteLinks.siteOrdersListURL(host)
	}
	return s.siteLinks.siteOrderURL(host, targetOrderID)
}

func commonStorefrontShopID(parts []store.OrderParticipant) string {
	common := ""
	for _, part := range parts {
		sid := strings.TrimSpace(part.StorefrontShopID)
		if sid == "" {
			continue
		}
		if common == "" {
			common = sid
		} else if common != sid {
			return ""
		}
	}
	return common
}

// resolveChatURL returns the absolute storefront URL for a buyer chat notification
// ("<scheme>://<subdomain>.<RootDomain>[:port]/?chat=<conversationID>"), or "" when the shop has no PUBLISHED site.
func (s *NotificationService) resolveChatURL(ctx context.Context, shopID, conversationID string) string {
	shopID = strings.TrimSpace(shopID)
	conversationID = strings.TrimSpace(conversationID)
	if s.siteResolver == nil || shopID == "" {
		return ""
	}
	lookupCtx, cancel := context.WithTimeout(ctx, s.siteLinks.LookupTimeout)
	defer cancel()
	subdomain, err := s.siteResolver.GetSiteSubdomain(lookupCtx, shopID)
	if err != nil {
		s.logger.WarnContext(ctx, "failed to resolve site subdomain for chat link",
			slog.String("shop_id", shopID),
			slog.String("error", err.Error()),
		)
		return ""
	}
	host := s.siteLinks.platformHost(subdomain)
	base := s.siteLinks.sitePathURL(host, "/", "")
	if base == "" {
		return ""
	}
	if conversationID == "" || strings.ContainsAny(conversationID, "/?#") {
		return base
	}
	return base + "?chat=" + url.QueryEscape(conversationID)
}

// siteTopupPaymentURL builds "<scheme>://<host>[:port]/checkout/pending/<topupPaymentID>[?order=<orderID>]"
// or "" when host or topupPaymentID is unusable (UC-A14).
func (c SiteLinkConfig) siteTopupPaymentURL(host, topupPaymentID, orderID string) string {
	topupPaymentID = strings.TrimSpace(topupPaymentID)
	orderID = strings.TrimSpace(orderID)
	if topupPaymentID == "" || strings.ContainsAny(topupPaymentID, "/?#") {
		return ""
	}
	base := c.sitePathURL(host, "/checkout/pending/", topupPaymentID)
	if base == "" {
		return ""
	}
	if orderID != "" && !strings.ContainsAny(orderID, "/?#") {
		return base + "?order=" + url.QueryEscape(orderID)
	}
	return base
}

// resolveTopupPaymentURL returns the absolute storefront checkout-pending link for a reconciliation
// top-up payment ("<scheme>://<subdomain>.<RootDomain>[:port]/checkout/pending/<topupPaymentID>?order=<orderID>"),
// or "" when the order has no PUBLISHED site or lookup fails (UC-A14).
func (s *NotificationService) resolveTopupPaymentURL(
	ctx context.Context,
	orderID, orderGroupID, storefrontShopID, topupPaymentID string,
) string {
	orderID = strings.TrimSpace(orderID)
	orderGroupID = strings.TrimSpace(orderGroupID)
	shopID := strings.TrimSpace(storefrontShopID)
	topupPaymentID = strings.TrimSpace(topupPaymentID)
	if s.siteResolver == nil || topupPaymentID == "" || strings.ContainsAny(topupPaymentID, "/?#") {
		return ""
	}

	targetOrderID := ""
	if orderID != "" && orderGroupID != "" && orderID != orderGroupID {
		targetOrderID = orderID
		if shopID == "" {
			if part, found, err := s.repo.GetOrderParticipant(ctx, orderID); err == nil && found {
				shopID = strings.TrimSpace(part.StorefrontShopID)
			}
		}
	} else {
		foundParticipant := false
		if orderID != "" {
			if part, found, err := s.repo.GetOrderParticipant(ctx, orderID); err == nil && found {
				foundParticipant = true
				targetOrderID = orderID
				if shopID == "" {
					shopID = strings.TrimSpace(part.StorefrontShopID)
				}
			}
		}
		if !foundParticipant {
			groupLookup := orderGroupID
			if groupLookup == "" {
				groupLookup = orderID
			}
			var parts []store.OrderParticipant
			if groupLookup != "" {
				if listed, err := s.repo.ListOrderParticipantsByGroup(ctx, groupLookup); err == nil {
					parts = listed
				}
			}
			switch len(parts) {
			case 1:
				targetOrderID = parts[0].OrderID
				if shopID == "" {
					shopID = strings.TrimSpace(parts[0].StorefrontShopID)
				}
			case 0:
				if orderID != "" && (orderGroupID == "" || orderID != orderGroupID) {
					targetOrderID = orderID
				}
			default:
				if shopID == "" {
					shopID = commonStorefrontShopID(parts)
				}
			}
		}
	}

	if shopID == "" {
		return ""
	}

	lookupCtx, cancel := context.WithTimeout(ctx, s.siteLinks.LookupTimeout)
	defer cancel()
	subdomain, err := s.siteResolver.GetSiteSubdomain(lookupCtx, shopID)
	if err != nil {
		s.logger.WarnContext(ctx, "failed to resolve site subdomain for topup payment link",
			slog.String("order_id", orderID),
			slog.String("shop_id", shopID),
			slog.String("error", err.Error()),
		)
		return ""
	}
	host := s.siteLinks.platformHost(subdomain)
	return s.siteLinks.siteTopupPaymentURL(host, topupPaymentID, targetOrderID)
}

func commonOrderShopID(parts []store.OrderParticipant) string {
	common := ""
	for _, part := range parts {
		sid := strings.TrimSpace(part.ShopID)
		if sid == "" {
			continue
		}
		if common == "" {
			common = sid
		} else if common != sid {
			return ""
		}
	}
	return common
}

// resolveOrderShopID finds the single shop ID associated with an order or checkout group
// (preferring storefront_shop_id, falling back to shop_id) for buyer sender-name and copy resolution.
func (s *NotificationService) resolveOrderShopID(ctx context.Context, orderID, orderGroupID, explicitShopID string) string {
	if sid := strings.TrimSpace(explicitShopID); sid != "" {
		return sid
	}
	orderID = strings.TrimSpace(orderID)
	orderGroupID = strings.TrimSpace(orderGroupID)
	if orderID != "" {
		if part, found, err := s.repo.GetOrderParticipant(ctx, orderID); err == nil && found {
			if sid := firstNonEmpty(part.StorefrontShopID, part.ShopID); sid != "" {
				return sid
			}
		}
	}
	groupLookup := firstNonEmpty(orderGroupID, orderID)
	if groupLookup != "" {
		if parts, err := s.repo.ListOrderParticipantsByGroup(ctx, groupLookup); err == nil {
			switch len(parts) {
			case 1:
				return firstNonEmpty(parts[0].StorefrontShopID, parts[0].ShopID)
			case 0:
			default:
				return firstNonEmpty(commonStorefrontShopID(parts), commonOrderShopID(parts))
			}
		}
	}
	return ""
}

// resolveVoucherURL returns the absolute storefront voucher link
// ("<scheme>://<subdomain>.<RootDomain>[:port]/account?tab=vouchers"), or "" when the shop site
// cannot be resolved (L10: never emit a relative /account?tab=vouchers link).
func (s *NotificationService) resolveVoucherURL(ctx context.Context, shopID string) string {
	shopID = strings.TrimSpace(shopID)
	if s.siteResolver == nil || shopID == "" {
		return ""
	}
	lookupCtx, cancel := context.WithTimeout(ctx, s.siteLinks.LookupTimeout)
	defer cancel()
	subdomain, err := s.siteResolver.GetSiteSubdomain(lookupCtx, shopID)
	if err != nil {
		s.logger.WarnContext(ctx, "failed to resolve site subdomain for voucher link",
			slog.String("shop_id", shopID),
			slog.String("error", err.Error()),
		)
		return ""
	}
	host := s.siteLinks.platformHost(subdomain)
	base := s.siteLinks.sitePathURL(host, "/account", "")
	if base == "" {
		return ""
	}
	return base + "?tab=vouchers"
}

// sellerAbsoluteURL builds an absolute Seller Center link rooted at WEB_BASE_URL (C2).
func (s *NotificationService) sellerAbsoluteURL(path string) string {
	base := strings.TrimRight(strings.TrimSpace(s.webBaseURL), "/")
	path = strings.TrimSpace(path)
	if base == "" || path == "" {
		return ""
	}
	if !strings.HasPrefix(path, "/") {
		path = "/" + path
	}
	return base + path
}

// applyDeliveryVoucherLink sets the voucher in-app link (empty if unresolved) and appends it to email.
func applyDeliveryVoucherLink(d *recipientDelivery, link string) {
	if d.inApp != nil {
		d.inApp.Link = link
	}
	if d.email != nil && link != "" {
		d.email.Body += "Xem mã giảm giá của bạn: " + link + "\n"
	}
}

// applyDeliverySellerLink appends a single absolute Seller Center link to a seller email body (C2).
func applyDeliverySellerLink(d *recipientDelivery, link string) {
	if d.email == nil || link == "" {
		return
	}
	label := strings.TrimSpace(d.sellerEmailLinkLabel)
	if label == "" {
		label = "Xem chi tiết"
	}
	d.email.Body += label + ": " + link + "\n"
}

// applyDeliveryTopupLink sets the buyer in-app link and appends the top-up payment link to email (UC-A14).
func applyDeliveryTopupLink(d *recipientDelivery, link string) {
	if d.inApp != nil {
		d.inApp.Link = link
	}
	if d.email != nil && link != "" {
		d.email.Body += "Thanh toán phần chuyển bù: " + link + "\n"
	}
}

// applyDeliveryOrderLink sets the buyer in-app link and appends the link to the buyer email body.
// An empty link leaves the notification without a link (no platform page to point to).
func applyDeliveryOrderLink(d *recipientDelivery, link string) {
	effectiveLink := link
	isOrderDetailLink := link != "" && strings.Contains(link, siteOrderPath)
	if d.appendReorderLink && isOrderDetailLink {
		effectiveLink = link + "?action=reorder"
	}
	if d.inApp != nil {
		d.inApp.Link = effectiveLink
	}
	if d.email != nil && effectiveLink != "" {
		if d.appendReorderLink {
			if isOrderDetailLink {
				d.email.Body += "Mua lại đơn hàng: " + effectiveLink + "\n"
			} else {
				d.email.Body += "Xem đơn hàng để mua lại: " + effectiveLink + "\n"
			}
		} else {
			d.email.Body += "Xem chi tiết đơn hàng: " + effectiveLink + "\n"
		}
	}
}
