//! gRPC and internal HTTP caller authentication + capability-based RBAC (F9).
//! Identity comes only from a verified EdDSA (Ed25519) JWT in the `authorization` metadata/header;
//! plain `x-user-id` / `x-user-role` / `x-shop-id` are never trusted.
//!
//! Staff role capabilities are loaded at compile time from the single shared matrix
//! `pkg/common/auth/capabilities.json` (F9). Service tokens satisfy ZERO staff capabilities
//! and are only accepted on explicitly listed `SERVICE_METHOD_ALLOWLIST` entries with
//! `kid == service == sub`.

use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use ed25519_dalek::{Signature, Signer, SigningKey, VerifyingKey};
use serde::{Deserialize, Serialize};
use tonic::metadata::MetadataMap;
use tonic::Status;

use crate::domain::PaymentWithAllocations;
use crate::error::PaymentError;

/// Required JWT `iss` claim for both end-user and internal service tokens.
pub const JWT_ISSUER: &str = "nexusmart";

/// Service identity and `kid` used when payment signs outgoing internal service tokens.
pub const PAYMENT_SERVICE_IDENTITY: &str = "payment-service";

/// Repository dev Ed25519 public keys (`x` values from `.agents/briefs/kien-truc-3-4-6/dev-keys.env`).
/// Any match in `USER_JWT_PUBLIC_JWKS`, `SERVICE_PUBLIC_JWKS`, or the public key derived from
/// `SERVICE_JWT_PRIVATE_KEY` causes startup to fail closed unless `ALLOW_DEV_KEYS=true`.
const DEV_PUBLIC_KEY_X: &[&str] = &[
    // user-dev-1
    "xUQncI4mCDFtgbTZuRKYCxyxsSBnofqxcBGx-zvIQr8",
    // order-service
    "sPkgJUYCiBrZWSbTDiPsLw6ILd2WZBJ4vrE3y8sA4LE",
    // product-service
    "ad2lGY3asSaYNL2imSUuH9-cB_a61GtEFtYl6avzyAQ",
    // cart-service
    "Qxb7REDkc5pUYQPvtdnZ_Tdj--8VJ_EJF0z8II0cUdw",
    // promotion-service
    "aa5S1hjm9QiFJBan9woQ84Z6RvAQIamEZbfNVwOYDsw",
    // shipping-service
    "VnN2EY8TA6BhHkqOKWbVbgWYJQXZd99kUiB5yAQ-rUY",
    // notification-service
    "REWkdrOxerF7IpdNZ72LFH4-JcO_xc-RXESMk6OM6FU",
    // search-service
    "PSjIP7qWyRqS2kgOKv_I4rQXjKQ-VoQpcAoUmWtvw9I",
    // payment-service
    "Zh8hRCpPvnqKhZHL9Oyccezoxnekzi4mLgJz-PAoffQ",
    // user-service
    "7cVhfBWr3bIiJUTnqHTDVXLBz7O-mJANTN2wEM0KVGA",
    // chat-service
    "K2HGbqUqZfCNbh7ZOvHZWshNbDRNO28X2a6gOIPP9_g",
    // assistant-service
    "ZIPjNtqkqt7hkje_C1Qh90dFDKIZi_zouClrZ-Ik068",
];

/// Returns true when `x` (canonical base64url-no-pad 32-byte Ed25519 public key) belongs to the
/// repository's dev keyset.
pub fn is_dev_public_key_x(x: &str) -> bool {
    DEV_PUBLIC_KEY_X.contains(&x)
}

/// Shared single-source-of-truth RBAC matrix (also consumed by Go `pkg/common/auth`).
const CAPABILITIES_JSON: &str = include_str!("../../../pkg/common/auth/capabilities.json");

// Payment-service capability identifiers (exact keys in `pkg/common/auth/capabilities.json`).
pub const CAP_FEES_PAYMENT_READ: &str = "fees.payment.read";
pub const CAP_FEES_PAYMENT_WRITE: &str = "fees.payment.write";
pub const CAP_LEDGER_READ: &str = "ledger.read";
pub const CAP_RECONCILIATION_WRITE: &str = "reconciliation.write";
pub const CAP_ESCROW_RELEASE: &str = "escrow.release";
pub const CAP_REFUNDS_READ: &str = "refunds.read";
pub const CAP_REFUNDS_CREATE: &str = "refunds.create";
pub const CAP_REFUNDS_APPROVE: &str = "refunds.approve";
pub const CAP_REFUNDS_SETTLE: &str = "refunds.settle";
pub const CAP_PAYOUTS_READ: &str = "payouts.read";
pub const CAP_PAYOUTS_DECIDE: &str = "payouts.decide";
pub const CAP_PAYMENT_METHODS_READ: &str = "payment_methods.read";
pub const CAP_PAYMENT_METHODS_WRITE: &str = "payment_methods.write";

/// Per-RPC allowlist of internal services authorized to authenticate with a service token
/// (verified via `SERVICE_PUBLIC_JWKS` with `kid == service == sub`) — p4 Item M.
/// Audited across all `services/*`: only `order-service` calls `PaymentService` with a service
/// token (gateway forwards end-user JWTs only; other services do not hold a `PaymentClient`).
const SERVICE_METHOD_ALLOWLIST: &[(&str, &[&str])] = &[
    ("CreatePayment", &["order-service"]),
    ("GetPayment", &["order-service"]),
    ("CancelPayment", &["order-service"]),
    ("CreateRefund", &["order-service"]),
    ("ListRefunds", &["order-service"]),
    ("GetFeeConfig", &["order-service"]),
    ("GetPaymentMethodConfigs", &["order-service"]),
    ("AdjustCODShippingFee", &["order-service"]),
    ("RecordReturnShippingFee", &["order-service"]),
];

#[derive(Deserialize)]
struct RawCapabilitiesFile {
    roles: Vec<String>,
    capabilities: HashMap<String, Vec<String>>,
}

struct CapabilityMatrix {
    roles: Vec<String>,
    role_set: HashSet<String>,
    capabilities: HashMap<String, HashSet<String>>,
}

impl CapabilityMatrix {
    fn parse(raw_json: &str) -> Self {
        let parsed: RawCapabilitiesFile = serde_json::from_str(raw_json)
            .expect("pkg/common/auth/capabilities.json must be valid JSON");
        assert!(
            !parsed.roles.is_empty(),
            "capabilities.json must declare at least one staff role"
        );
        let mut roles = Vec::with_capacity(parsed.roles.len());
        let mut role_set = HashSet::with_capacity(parsed.roles.len());
        for role in parsed.roles {
            let norm = role.trim().to_ascii_lowercase();
            assert!(!norm.is_empty(), "capabilities.json contains empty role");
            if role_set.insert(norm.clone()) {
                roles.push(norm);
            }
        }
        let mut capabilities = HashMap::with_capacity(parsed.capabilities.len());
        for (cap, cap_roles) in parsed.capabilities {
            let cap_norm = cap.trim().to_string();
            assert!(
                !cap_norm.is_empty(),
                "capabilities.json contains empty capability key"
            );
            let mut allowed = HashSet::with_capacity(cap_roles.len());
            for role in cap_roles {
                let norm = role.trim().to_ascii_lowercase();
                assert!(
                    role_set.contains(&norm),
                    "capabilities.json: capability '{cap_norm}' references unknown role '{norm}'"
                );
                allowed.insert(norm);
            }
            capabilities.insert(cap_norm, allowed);
        }
        Self {
            roles,
            role_set,
            capabilities,
        }
    }
}

static CAPABILITY_MATRIX: OnceLock<CapabilityMatrix> = OnceLock::new();

fn capability_matrix() -> &'static CapabilityMatrix {
    CAPABILITY_MATRIX.get_or_init(|| CapabilityMatrix::parse(CAPABILITIES_JSON))
}

/// Returns all declared staff roles from `capabilities.json` in declaration order.
pub fn staff_roles() -> &'static [String] {
    &capability_matrix().roles
}

/// Returns true when `role` is a recognized staff role declared in `capabilities.json`.
pub fn is_staff_role(role: &str) -> bool {
    let norm = role.trim().to_ascii_lowercase();
    capability_matrix().role_set.contains(&norm)
}

/// Returns true when `role` is granted `capability` in `capabilities.json`.
pub fn role_has_capability(role: &str, capability: &str) -> bool {
    let norm_role = role.trim().to_ascii_lowercase();
    let norm_cap = capability.trim();
    if norm_role.is_empty() || norm_cap.is_empty() {
        return false;
    }
    capability_matrix()
        .capabilities
        .get(norm_cap)
        .is_some_and(|roles| roles.contains(&norm_role))
}

/// Authenticated caller as seen by gRPC and HTTP handlers.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Caller {
    pub role: String,
    pub user_id: String,
    pub shop_id: String,
    pub is_service: bool,
    pub service: String,
    pub exp: Option<i64>,
}

impl Caller {
    /// Returns true iff caller is an authenticated `admin` or `super_admin` end-user (never a
    /// service token, never narrower staff roles like `cskh`/`accountant`/`ops`/`moderator`).
    /// Used for non-§4.11 payment-lifecycle ownership overrides (`CreatePayment`, `CancelPayment`).
    pub fn is_admin_role(&self) -> bool {
        !self.is_service && matches!(self.role.as_str(), "admin" | "super_admin")
    }

    /// Checks whether this caller holds `capability` in `capabilities.json`.
    /// Service tokens NEVER satisfy staff capabilities (F9).
    pub fn has_capability(&self, capability: &str) -> bool {
        !self.is_service && role_has_capability(&self.role, capability)
    }

    /// Checks whether this caller holds at least one capability in `capabilities`.
    /// Service tokens NEVER satisfy staff capabilities (F9).
    pub fn has_any_capability(&self, capabilities: &[&str]) -> bool {
        !self.is_service
            && capabilities
                .iter()
                .any(|cap| role_has_capability(&self.role, cap))
    }

    /// Returns true when this caller is an authenticated staff user (not a service token).
    pub fn is_staff(&self) -> bool {
        !self.is_service && is_staff_role(&self.role)
    }
}

/// Caller-scoped visibility for a payment record and its shop allocations.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PaymentViewScope {
    /// Staff with payment/refund read capability (`refunds.read` or `ledger.read`), or verified
    /// internal service token: full payment and allocations.
    Full,
    /// Buyer owner (including a seller purchasing as a buyer): all allocations with
    /// `commission_vnd = 0`; buyer QR/pay_url/provider_ref and full amount preserved.
    BuyerOwner,
    /// Seller who only owns one or more shop allocations (not the buyer owner):
    /// restricted to `shop_id`, with buyer QR/pay_url/provider_ref redacted and shop-scoped amount.
    SellerAllocation { shop_id: String },
}

/// Enforces object-level read access for a payment and resolves the caller's visibility scope
/// (staff with `refunds.read`/`ledger.read`, verified service token, payment owner regardless of
/// role — including `seller` or `moderator` shopping as a buyer — or seller with a matching shop
/// allocation). Shared by gRPC `GetPayment` and HTTP SSE.
pub fn resolve_payment_read_scope(
    caller: &Caller,
    pwa: &PaymentWithAllocations,
) -> crate::error::Result<PaymentViewScope> {
    if caller.is_service || caller.has_any_capability(&[CAP_REFUNDS_READ, CAP_LEDGER_READ]) {
        return Ok(PaymentViewScope::Full);
    }
    if !caller.user_id.is_empty() && pwa.payment.user_id == caller.user_id {
        return Ok(PaymentViewScope::BuyerOwner);
    }
    if caller.role == "seller"
        && !caller.shop_id.is_empty()
        && pwa.allocations.iter().any(|a| a.shop_id == caller.shop_id)
    {
        return Ok(PaymentViewScope::SellerAllocation {
            shop_id: caller.shop_id.clone(),
        });
    }
    Err(PaymentError::Forbidden(
        "cannot access another user's payment".to_string(),
    ))
}

/// Enforces object-level read access for a payment. Shared by gRPC `GetPayment` and HTTP SSE.
pub fn require_payment_read_access(
    caller: &Caller,
    pwa: &PaymentWithAllocations,
) -> crate::error::Result<()> {
    resolve_payment_read_scope(caller, pwa).map(|_| ())
}

/// Computes a seller's payable portion across their own allocations in a payment:
/// `sum(subtotal_vnd + shipping_fee_vnd - platform_discount_vnd)` clamped to `>= 0`.
pub fn seller_scoped_amount_vnd(pwa: &PaymentWithAllocations, shop_id: &str) -> i64 {
    pwa.allocations
        .iter()
        .filter(|a| a.shop_id == shop_id)
        .fold(0_i64, |acc, a| {
            let alloc_payable = a
                .subtotal_vnd
                .saturating_add(a.shipping_fee_vnd)
                .saturating_sub(a.platform_discount_vnd);
            acc.saturating_add(alloc_payable)
        })
        .max(0)
}

/// Resolves a safe top-level `order_id` for a seller-allocation-only view without leaking
/// another shop's sub-order ID.
pub fn seller_scoped_order_id(pwa: &PaymentWithAllocations, shop_id: &str) -> String {
    if pwa.payment.order_id == pwa.payment.order_group_id
        || pwa
            .allocations
            .iter()
            .any(|a| a.shop_id == shop_id && a.order_id == pwa.payment.order_id)
    {
        return pwa.payment.order_id.clone();
    }
    pwa.allocations
        .iter()
        .find(|a| a.shop_id == shop_id)
        .map(|a| a.order_id.clone())
        .unwrap_or_default()
}

#[derive(Deserialize)]
struct RawJwks {
    keys: Vec<RawJwk>,
}

#[derive(Deserialize)]
struct RawJwk {
    #[serde(default)]
    kty: String,
    #[serde(default)]
    crv: String,
    #[serde(default)]
    alg: Option<String>,
    #[serde(default, rename = "use")]
    key_use: Option<String>,
    #[serde(default)]
    kid: String,
    #[serde(default)]
    x: String,
}

#[derive(Deserialize)]
struct JwtHeader {
    #[serde(default)]
    alg: String,
    #[serde(default)]
    typ: Option<String>,
    #[serde(default)]
    kid: String,
}

#[derive(Serialize)]
struct JwtHeaderOut<'a> {
    alg: &'static str,
    typ: &'static str,
    kid: &'a str,
}

#[derive(Deserialize)]
struct Claims {
    #[serde(default)]
    sub: String,
    #[serde(default)]
    role: String,
    #[serde(default)]
    shop_id: String,
    #[serde(default)]
    service: Option<String>,
    exp: i64,
    #[serde(default)]
    iss: String,
}

#[derive(Serialize)]
struct ServiceTokenClaims<'a> {
    sub: &'a str,
    role: &'static str,
    service: &'a str,
    jti: String,
    iat: i64,
    exp: i64,
    iss: &'static str,
}

fn parse_jwks(
    env_name: &str,
    raw_json: &str,
    allow_dev_keys: bool,
) -> anyhow::Result<HashMap<String, VerifyingKey>> {
    if raw_json.trim().is_empty() {
        anyhow::bail!("{env_name} must be set");
    }
    let parsed: RawJwks = serde_json::from_str(raw_json)
        .map_err(|e| anyhow::anyhow!("{env_name} must be valid JWKS JSON: {e}"))?;
    if parsed.keys.is_empty() {
        anyhow::bail!("{env_name} must contain at least one key");
    }

    let mut keys = HashMap::with_capacity(parsed.keys.len());
    for (idx, jwk) in parsed.keys.into_iter().enumerate() {
        if jwk.kty != "OKP" {
            anyhow::bail!("{env_name} key[{idx}] must have kty=\"OKP\"");
        }
        if jwk.crv != "Ed25519" {
            anyhow::bail!("{env_name} key[{idx}] must have crv=\"Ed25519\"");
        }
        if let Some(ref alg) = jwk.alg {
            if alg != "EdDSA" {
                anyhow::bail!("{env_name} key[{idx}] has unsupported alg \"{alg}\"");
            }
        }
        if let Some(ref key_use) = jwk.key_use {
            if key_use != "sig" {
                anyhow::bail!("{env_name} key[{idx}] must have use=\"sig\"");
            }
        }
        if jwk.kid.is_empty() || jwk.kid != jwk.kid.trim() {
            anyhow::bail!("{env_name} key[{idx}] must have a non-empty trimmed kid");
        }
        let raw_x = URL_SAFE_NO_PAD.decode(&jwk.x).map_err(|_| {
            anyhow::anyhow!(
                "{env_name} key '{}' has invalid base64url (no padding) x",
                jwk.kid
            )
        })?;
        let pub_bytes: [u8; 32] = raw_x.try_into().map_err(|v: Vec<u8>| {
            anyhow::anyhow!(
                "{env_name} key '{}' must decode to 32-byte Ed25519 public key (got {})",
                jwk.kid,
                v.len()
            )
        })?;
        let verifying_key = VerifyingKey::from_bytes(&pub_bytes).map_err(|_| {
            anyhow::anyhow!(
                "{env_name} key '{}' is not a valid Ed25519 public key",
                jwk.kid
            )
        })?;
        if verifying_key.is_weak() {
            anyhow::bail!("{env_name} key '{}' is a weak Ed25519 key", jwk.kid);
        }
        let canonical_x = URL_SAFE_NO_PAD.encode(verifying_key.to_bytes());
        if !allow_dev_keys && is_dev_public_key_x(&canonical_x) {
            anyhow::bail!(
                "{env_name} key '{}' matches a repository dev key, which is forbidden unless ALLOW_DEV_KEYS=true",
                jwk.kid
            );
        }
        if keys.insert(jwk.kid.clone(), verifying_key).is_some() {
            anyhow::bail!("{env_name} contains duplicate kid '{}'", jwk.kid);
        }
    }
    Ok(keys)
}

/// Parses a base64url-encoded (no padding) 32-byte Ed25519 seed into a `SigningKey`.
pub fn parse_service_private_key(seed_b64: &str) -> anyhow::Result<SigningKey> {
    let trimmed = seed_b64.trim();
    if trimmed.is_empty() {
        anyhow::bail!("SERVICE_JWT_PRIVATE_KEY must be set");
    }
    let decoded = URL_SAFE_NO_PAD.decode(trimmed).map_err(|_| {
        anyhow::anyhow!("SERVICE_JWT_PRIVATE_KEY must be valid base64url without padding")
    })?;
    let seed: [u8; 32] = decoded.try_into().map_err(|v: Vec<u8>| {
        anyhow::anyhow!(
            "SERVICE_JWT_PRIVATE_KEY must decode to 32-byte Ed25519 seed (got {})",
            v.len()
        )
    })?;
    Ok(SigningKey::from_bytes(&seed))
}

/// Validates `SERVICE_JWT_PRIVATE_KEY` at startup, failing closed if missing, malformed, or
/// derived from a repository dev key when `allow_dev_keys` is false.
pub fn validate_service_private_key(
    seed_b64: &str,
    allow_dev_keys: bool,
) -> anyhow::Result<SigningKey> {
    let signing_key = parse_service_private_key(seed_b64)?;
    let pub_x = URL_SAFE_NO_PAD.encode(signing_key.verifying_key().to_bytes());
    if !allow_dev_keys && is_dev_public_key_x(&pub_x) {
        anyhow::bail!(
            "SERVICE_JWT_PRIVATE_KEY matches a repository dev key, which is forbidden unless ALLOW_DEV_KEYS=true"
        );
    }
    Ok(signing_key)
}

/// Verifies end-user JWTs (`USER_JWT_PUBLIC_JWKS`) and internal service tokens
/// (`SERVICE_PUBLIC_JWKS`) using EdDSA (Ed25519).
#[derive(Clone)]
pub struct GrpcAuth {
    user_keys: HashMap<String, VerifyingKey>,
    service_keys: HashMap<String, VerifyingKey>,
}

impl GrpcAuth {
    pub fn new(
        user_jwks_json: &str,
        service_jwks_json: &str,
        allow_dev_keys: bool,
    ) -> anyhow::Result<Self> {
        let user_keys = parse_jwks("USER_JWT_PUBLIC_JWKS", user_jwks_json, allow_dev_keys)?;
        let service_keys = parse_jwks("SERVICE_PUBLIC_JWKS", service_jwks_json, allow_dev_keys)?;
        for kid in user_keys.keys() {
            if service_keys.contains_key(kid) {
                anyhow::bail!(
                    "kid '{kid}' appears in both USER_JWT_PUBLIC_JWKS and SERVICE_PUBLIC_JWKS"
                );
            }
        }
        // Eagerly validate the embedded capability matrix at startup.
        let _ = capability_matrix();
        Ok(Self {
            user_keys,
            service_keys,
        })
    }

    /// Verifies an end-user EdDSA JWT against `USER_JWT_PUBLIC_JWKS`.
    /// Rejects service tokens (unknown kid in user JWKS or any `service` claim present).
    pub fn verify_user_token(&self, token: &str) -> crate::error::Result<Caller> {
        let (_kid, claims) = verify_eddsa(token, &self.user_keys)
            .ok_or_else(|| PaymentError::Unauthorized("invalid access token".to_string()))?;
        if claims.service.is_some() {
            return Err(PaymentError::Unauthorized(
                "invalid access token".to_string(),
            ));
        }
        to_caller(claims, false)
    }

    /// Verifies an internal service EdDSA JWT against `SERVICE_PUBLIC_JWKS` with
    /// `kid == service == sub` (does not apply `SERVICE_METHOD_ALLOWLIST`).
    pub fn verify_service_token(&self, token: &str) -> crate::error::Result<Caller> {
        let (kid, claims) = verify_eddsa(token, &self.service_keys)
            .ok_or_else(|| PaymentError::Unauthorized("invalid access token".to_string()))?;
        let Some(ref svc) = claims.service else {
            return Err(PaymentError::Unauthorized(
                "invalid access token".to_string(),
            ));
        };
        if svc.is_empty() || svc != &kid || claims.sub != kid {
            return Err(PaymentError::Unauthorized(
                "invalid access token".to_string(),
            ));
        }
        to_caller(claims, true)
    }

    /// Authenticates from a raw `Authorization` header value (`Bearer <jwt>`) for `method`.
    pub fn authenticate_header(
        &self,
        authorization: Option<&str>,
        method: &str,
    ) -> crate::error::Result<Caller> {
        let token = extract_bearer(authorization)
            .ok_or_else(|| PaymentError::Unauthorized("authentication required".to_string()))?;

        let Some(header) = parse_eddsa_header(token) else {
            return Err(PaymentError::Unauthorized(
                "invalid access token".to_string(),
            ));
        };

        if self.user_keys.contains_key(&header.kid) {
            return self.verify_user_token(token);
        }
        if self.service_keys.contains_key(&header.kid) {
            let caller = self.verify_service_token(token)?;
            let Some((_, allowed_services)) = SERVICE_METHOD_ALLOWLIST
                .iter()
                .find(|(rpc, _)| *rpc == method)
            else {
                return Err(PaymentError::Forbidden(
                    "service identity not allowed for this RPC".to_string(),
                ));
            };
            let caller_service = caller.service.as_str();
            if !allowed_services.contains(&caller_service) {
                return Err(PaymentError::Forbidden(format!(
                    "service '{caller_service}' is not allowed for RPC '{method}'"
                )));
            }
            return Ok(caller);
        }
        Err(PaymentError::Unauthorized(
            "invalid access token".to_string(),
        ))
    }

    /// Authenticates the caller of `method` (bare RPC name, e.g. "GetPayment").
    #[allow(clippy::result_large_err)]
    pub fn authenticate(&self, md: &MetadataMap, method: &str) -> Result<Caller, Status> {
        let header = md.get("authorization").and_then(|v| v.to_str().ok());
        self.authenticate_header(header, method)
            .map_err(|e| e.to_tonic_status())
    }

    /// Authenticates when an `authorization` header is present and non-empty; returns `Ok(None)`
    /// for unauthenticated public callers (used by `GetPaymentMethodConfigs`).
    #[allow(clippy::result_large_err)]
    pub fn authenticate_optional(
        &self,
        md: &MetadataMap,
        method: &str,
    ) -> Result<Option<Caller>, Status> {
        let Some(raw) = md.get("authorization") else {
            return Ok(None);
        };
        let header = raw
            .to_str()
            .map_err(|_| Status::unauthenticated("invalid authorization metadata"))?;
        if header.trim().is_empty() {
            return Ok(None);
        }
        self.authenticate_header(Some(header), method)
            .map(Some)
            .map_err(|e| e.to_tonic_status())
    }
}

fn extract_bearer(raw: Option<&str>) -> Option<&str> {
    raw.map(str::trim)
        .and_then(|v| {
            v.strip_prefix("Bearer ")
                .or_else(|| v.strip_prefix("bearer "))
        })
        .map(str::trim)
        .filter(|t| !t.is_empty())
}

fn to_caller(c: Claims, is_service: bool) -> crate::error::Result<Caller> {
    let role = c.role.trim().to_ascii_lowercase();
    if role.is_empty() {
        return Err(PaymentError::Unauthorized("token has no role".to_string()));
    }
    Ok(Caller {
        role,
        user_id: c.sub.trim().to_string(),
        shop_id: c.shop_id.trim().to_string(),
        is_service,
        service: if is_service {
            c.service.unwrap_or_default()
        } else {
            String::new()
        },
        exp: Some(c.exp),
    })
}

fn split_jwt(token: &str) -> Option<(&str, &str, &str)> {
    let mut parts = token.split('.');
    let (header, payload, sig) = (parts.next()?, parts.next()?, parts.next()?);
    if parts.next().is_some() {
        return None;
    }
    Some((header, payload, sig))
}

fn parse_eddsa_header(token: &str) -> Option<JwtHeader> {
    let (header_b64, _, _) = split_jwt(token)?;
    let hdr_bytes = URL_SAFE_NO_PAD.decode(header_b64).ok()?;
    let hdr: JwtHeader = serde_json::from_slice(&hdr_bytes).ok()?;
    if hdr.alg != "EdDSA" || hdr.kid.is_empty() {
        return None;
    }
    if let Some(ref typ) = hdr.typ {
        if typ != "JWT" {
            return None;
        }
    }
    Some(hdr)
}

/// Returns `(kid, Claims)` of a well-formed, correctly signed, unexpired EdDSA JWT
/// verified against `keys` with `iss == "nexusmart"`.
fn verify_eddsa(token: &str, keys: &HashMap<String, VerifyingKey>) -> Option<(String, Claims)> {
    let (header_b64, payload_b64, sig_b64) = split_jwt(token)?;
    let hdr = parse_eddsa_header(token)?;
    let verifying_key = keys.get(&hdr.kid)?;

    let sig_raw = URL_SAFE_NO_PAD.decode(sig_b64).ok()?;
    let sig_bytes: [u8; 64] = sig_raw.try_into().ok()?;
    let signature = Signature::from_bytes(&sig_bytes);

    let mut signing_input = Vec::with_capacity(header_b64.len() + 1 + payload_b64.len());
    signing_input.extend_from_slice(header_b64.as_bytes());
    signing_input.push(b'.');
    signing_input.extend_from_slice(payload_b64.as_bytes());
    verifying_key
        .verify_strict(&signing_input, &signature)
        .ok()?;

    let payload_bytes = URL_SAFE_NO_PAD.decode(payload_b64).ok()?;
    let claims: Claims = serde_json::from_slice(&payload_bytes).ok()?;
    if claims.iss != JWT_ISSUER
        || claims.exp <= chrono::Utc::now().timestamp()
        || claims.sub.trim().is_empty()
    {
        return None;
    }
    Some((hdr.kid, claims))
}

/// Signs a short-lived EdDSA (Ed25519) internal service token compatible with Go `pkg/common/auth`.
/// `private_key_b64` is a base64url (no padding) 32-byte Ed25519 seed (`SERVICE_JWT_PRIVATE_KEY`).
pub fn sign_service_token(
    private_key_b64: &str,
    service_name: &str,
) -> crate::error::Result<String> {
    let svc = service_name.trim();
    if svc.is_empty() {
        return Err(PaymentError::Internal(
            "service_name must be non-empty".to_string(),
        ));
    }
    let signing_key = parse_service_private_key(private_key_b64)
        .map_err(|e| PaymentError::Internal(e.to_string()))?;
    let now = chrono::Utc::now().timestamp();
    let header = JwtHeaderOut {
        alg: "EdDSA",
        typ: "JWT",
        kid: svc,
    };
    let claims = ServiceTokenClaims {
        sub: svc,
        role: "admin",
        service: svc,
        jti: uuid::Uuid::new_v4().to_string(),
        iat: now,
        exp: now + 60,
        iss: JWT_ISSUER,
    };
    let header_json = serde_json::to_vec(&header)
        .map_err(|_| PaymentError::Internal("failed to serialize jwt header".to_string()))?;
    let payload_json = serde_json::to_vec(&claims)
        .map_err(|_| PaymentError::Internal("failed to serialize jwt claims".to_string()))?;
    let header_b64 = URL_SAFE_NO_PAD.encode(header_json);
    let payload_b64 = URL_SAFE_NO_PAD.encode(payload_json);
    let signing_input = format!("{header_b64}.{payload_b64}");
    let sig = signing_key.sign(signing_input.as_bytes());
    let sig_b64 = URL_SAFE_NO_PAD.encode(sig.to_bytes());
    Ok(format!("{signing_input}.{sig_b64}"))
}

/// Deterministic non-dev Ed25519 key fixtures shared by unit tests across crate modules.
#[cfg(test)]
pub(crate) mod test_keys {
    use super::*;
    use serde_json::json;

    pub(crate) const USER_KID: &str = "unit-user-1";
    pub(crate) const USER_SEED: [u8; 32] = [0x11; 32];
    pub(crate) const WRONG_SEED: [u8; 32] = [0xEE; 32];

    const SERVICE_SEEDS: &[(&str, [u8; 32])] = &[
        ("order-service", [0x21; 32]),
        ("payment-service", [0x22; 32]),
        ("product-service", [0x23; 32]),
        ("shipping-service", [0x24; 32]),
        ("notification-service", [0x25; 32]),
        ("promotion-service", [0x26; 32]),
        ("user-service", [0x27; 32]),
        ("cart-service", [0x28; 32]),
        ("chat-service", [0x29; 32]),
        ("search-service", [0x2A; 32]),
        ("assistant-service", [0x2B; 32]),
        ("gateway", [0x2C; 32]),
    ];

    pub(crate) fn seed_b64(seed: &[u8; 32]) -> String {
        URL_SAFE_NO_PAD.encode(seed)
    }

    pub(crate) fn jwks_from_seeds(entries: &[(&str, [u8; 32])]) -> String {
        let keys: Vec<serde_json::Value> = entries
            .iter()
            .map(|(kid, seed)| {
                let sk = SigningKey::from_bytes(seed);
                let x = URL_SAFE_NO_PAD.encode(sk.verifying_key().to_bytes());
                json!({
                    "kty": "OKP",
                    "crv": "Ed25519",
                    "alg": "EdDSA",
                    "use": "sig",
                    "kid": kid,
                    "x": x,
                })
            })
            .collect();
        json!({ "keys": keys }).to_string()
    }

    pub(crate) fn user_jwks() -> String {
        jwks_from_seeds(&[(USER_KID, USER_SEED)])
    }

    pub(crate) fn service_jwks() -> String {
        jwks_from_seeds(SERVICE_SEEDS)
    }

    pub(crate) fn payment_private_key() -> String {
        seed_b64(&service_seed("payment-service"))
    }

    pub(crate) fn service_seed(service_name: &str) -> [u8; 32] {
        SERVICE_SEEDS
            .iter()
            .find(|(name, _)| *name == service_name)
            .map(|(_, seed)| *seed)
            .unwrap_or_else(|| panic!("unknown unit-test service '{service_name}'"))
    }

    pub(crate) fn grpc_auth() -> GrpcAuth {
        GrpcAuth::new(&user_jwks(), &service_jwks(), false).expect("unit-test GrpcAuth")
    }

    pub(crate) fn sign_raw_eddsa(seed: &[u8; 32], kid: &str, claims: serde_json::Value) -> String {
        let sk = SigningKey::from_bytes(seed);
        let header = JwtHeaderOut {
            alg: "EdDSA",
            typ: "JWT",
            kid,
        };
        let header_b64 = URL_SAFE_NO_PAD.encode(serde_json::to_vec(&header).unwrap());
        let payload_b64 = URL_SAFE_NO_PAD.encode(claims.to_string());
        let signing_input = format!("{header_b64}.{payload_b64}");
        let sig = sk.sign(signing_input.as_bytes());
        format!("{signing_input}.{}", URL_SAFE_NO_PAD.encode(sig.to_bytes()))
    }

    pub(crate) fn sign_user_eddsa(mut claims: serde_json::Value) -> String {
        if let Some(obj) = claims.as_object_mut() {
            obj.entry("iss").or_insert_with(|| json!(JWT_ISSUER));
        }
        sign_raw_eddsa(&USER_SEED, USER_KID, claims)
    }

    pub(crate) fn sign_service_eddsa(service_name: &str, mut claims: serde_json::Value) -> String {
        if let Some(obj) = claims.as_object_mut() {
            obj.entry("iss").or_insert_with(|| json!(JWT_ISSUER));
        }
        let seed = service_seed(service_name);
        sign_raw_eddsa(&seed, service_name, claims)
    }
}

#[cfg(test)]
mod tests {
    use super::test_keys::*;
    use super::*;
    use serde_json::json;
    use tonic::metadata::MetadataValue;

    // Exact dev fixtures from `.agents/briefs/kien-truc-3-4-6/dev-keys.env` and `dev-tokens.env`.
    const DEV_USER_PUBLIC_JWKS: &str = r#"{"keys":[{"kty":"OKP","crv":"Ed25519","alg":"EdDSA","use":"sig","kid":"user-dev-1","x":"xUQncI4mCDFtgbTZuRKYCxyxsSBnofqxcBGx-zvIQr8"}]}"#;
    const DEV_SERVICE_PUBLIC_JWKS: &str = r#"{"keys":[{"kty":"OKP","crv":"Ed25519","alg":"EdDSA","use":"sig","kid":"order-service","x":"sPkgJUYCiBrZWSbTDiPsLw6ILd2WZBJ4vrE3y8sA4LE"},{"kty":"OKP","crv":"Ed25519","alg":"EdDSA","use":"sig","kid":"product-service","x":"ad2lGY3asSaYNL2imSUuH9-cB_a61GtEFtYl6avzyAQ"},{"kty":"OKP","crv":"Ed25519","alg":"EdDSA","use":"sig","kid":"cart-service","x":"Qxb7REDkc5pUYQPvtdnZ_Tdj--8VJ_EJF0z8II0cUdw"},{"kty":"OKP","crv":"Ed25519","alg":"EdDSA","use":"sig","kid":"promotion-service","x":"aa5S1hjm9QiFJBan9woQ84Z6RvAQIamEZbfNVwOYDsw"},{"kty":"OKP","crv":"Ed25519","alg":"EdDSA","use":"sig","kid":"shipping-service","x":"VnN2EY8TA6BhHkqOKWbVbgWYJQXZd99kUiB5yAQ-rUY"},{"kty":"OKP","crv":"Ed25519","alg":"EdDSA","use":"sig","kid":"notification-service","x":"REWkdrOxerF7IpdNZ72LFH4-JcO_xc-RXESMk6OM6FU"},{"kty":"OKP","crv":"Ed25519","alg":"EdDSA","use":"sig","kid":"search-service","x":"PSjIP7qWyRqS2kgOKv_I4rQXjKQ-VoQpcAoUmWtvw9I"},{"kty":"OKP","crv":"Ed25519","alg":"EdDSA","use":"sig","kid":"payment-service","x":"Zh8hRCpPvnqKhZHL9Oyccezoxnekzi4mLgJz-PAoffQ"},{"kty":"OKP","crv":"Ed25519","alg":"EdDSA","use":"sig","kid":"user-service","x":"7cVhfBWr3bIiJUTnqHTDVXLBz7O-mJANTN2wEM0KVGA"},{"kty":"OKP","crv":"Ed25519","alg":"EdDSA","use":"sig","kid":"chat-service","x":"K2HGbqUqZfCNbh7ZOvHZWshNbDRNO28X2a6gOIPP9_g"},{"kty":"OKP","crv":"Ed25519","alg":"EdDSA","use":"sig","kid":"assistant-service","x":"ZIPjNtqkqt7hkje_C1Qh90dFDKIZi_zouClrZ-Ik068"}]}"#;
    const DEV_PAYMENT_PRIVATE_KEY: &str = "1ANUKiXJUeW2JBIF7AUgeFLJc9m1joLUhPTmdQD9Vqs";
    const DEV_CHAT_PRIVATE_KEY: &str = "BbgrPtBINHZVo3CoHH8ryf2qIoYPzUITIhG9l60Nm4Y";
    const DEV_USER_PRIVATE_KEY: &str = "clb5jrFnLTK2hyK1O_FOsX_alagAotBJ1_53uK0uzb4";
    const DEV_ORDER_PRIVATE_KEY: &str = "JYSSkAh4XsKA8nAWIDYoIakfyj47_Yi0LFRrWql3D3s";

    const USER_TOKEN_BUYER: &str = "eyJhbGciOiJFZERTQSIsInR5cCI6IkpXVCIsImtpZCI6InVzZXItZGV2LTEifQ.eyJzdWIiOiIxMTExMTExMS0xMTExLTExMTEtMTExMS0xMTExMTExMTExMTEiLCJyb2xlIjoiYnV5ZXIiLCJqdGkiOiJ0ZXN0LWp0aS0xIiwiaWF0IjoxNzY0NTQ3MjAwLCJleHAiOjQxMDI0NDQ4MDAsImlzcyI6Im5leHVzbWFydCJ9.Yp-lKHe2mg5IjjNKYK-wod-41Y0Yw7S22zvinQgAZ5y237l85xo0yW8G0CeeadHU_cE-CNNEdDfZvZLTnAUKBQ";
    const SERVICE_TOKEN_ORDER: &str = "eyJhbGciOiJFZERTQSIsInR5cCI6IkpXVCIsImtpZCI6Im9yZGVyLXNlcnZpY2UifQ.eyJzdWIiOiJvcmRlci1zZXJ2aWNlIiwicm9sZSI6ImFkbWluIiwic2VydmljZSI6Im9yZGVyLXNlcnZpY2UiLCJqdGkiOiJ0ZXN0LWp0aS0yIiwiaWF0IjoxNzY0NTQ3MjAwLCJleHAiOjQxMDI0NDQ4MDAsImlzcyI6Im5leHVzbWFydCJ9._sHUzYz3Jt6do4fgQvf3rz_HA-47VXAZTTOuVrqbB_DRH4-B_v5zEkmqjY-ijhL6DypX6BdpAK06vQ4hGDERAA";
    const SERVICE_TOKEN_CHAT_FORGING_ORDER: &str = "eyJhbGciOiJFZERTQSIsInR5cCI6IkpXVCIsImtpZCI6Im9yZGVyLXNlcnZpY2UifQ.eyJzdWIiOiJvcmRlci1zZXJ2aWNlIiwicm9sZSI6ImFkbWluIiwic2VydmljZSI6Im9yZGVyLXNlcnZpY2UiLCJqdGkiOiJ0ZXN0LWp0aS0zIiwiaWF0IjoxNzY0NTQ3MjAwLCJleHAiOjQxMDI0NDQ4MDAsImlzcyI6Im5leHVzbWFydCJ9.WDEY6r7eO8bduKp1LRg8vPV5mgsZaxtBdNh5jnePnhva7NXTjQUF03oMi6xCAlJ-MUvSOJo8-pla1m8Fw20ACw";

    fn auth() -> GrpcAuth {
        grpc_auth()
    }

    fn dev_auth() -> GrpcAuth {
        GrpcAuth::new(DEV_USER_PUBLIC_JWKS, DEV_SERVICE_PUBLIC_JWKS, true).unwrap()
    }

    fn exp_in(secs: i64) -> i64 {
        chrono::Utc::now().timestamp() + secs
    }

    fn md(pairs: &[(&'static str, String)]) -> MetadataMap {
        let mut m = MetadataMap::new();
        for (k, v) in pairs {
            m.insert(*k, MetadataValue::try_from(v.as_str()).unwrap());
        }
        m
    }

    fn bearer(tok: impl AsRef<str>) -> (&'static str, String) {
        ("authorization", format!("Bearer {}", tok.as_ref()))
    }

    #[test]
    fn eddsa_contract_dev_tokens_and_cross_language_vectors() {
        let a = dev_auth();

        // 1. USER_TOKEN_BUYER valid with USER_JWT_PUBLIC_JWKS.
        let buyer = a
            .authenticate(&md(&[bearer(USER_TOKEN_BUYER)]), "GetPayment")
            .expect("USER_TOKEN_BUYER must verify");
        assert_eq!(buyer.user_id, "11111111-1111-1111-1111-111111111111");
        assert_eq!(buyer.role, "buyer");
        assert!(!buyer.is_service);
        assert!(buyer.service.is_empty());

        // 2. SERVICE_TOKEN_ORDER allowed on CreatePayment.
        let order_svc = a
            .authenticate(&md(&[bearer(SERVICE_TOKEN_ORDER)]), "CreatePayment")
            .expect("SERVICE_TOKEN_ORDER must be allowed on CreatePayment");
        assert_eq!(order_svc.user_id, "order-service");
        assert_eq!(order_svc.role, "admin");
        assert!(order_svc.is_service);
        assert_eq!(order_svc.service, "order-service");

        // 3. SERVICE_TOKEN_CHAT_FORGING_ORDER MUST be rejected (signature mismatch against order-service pubkey).
        let forged_err = a
            .authenticate(
                &md(&[bearer(SERVICE_TOKEN_CHAT_FORGING_ORDER)]),
                "CreatePayment",
            )
            .unwrap_err();
        assert_eq!(forged_err.code(), tonic::Code::Unauthenticated);
    }

    #[test]
    fn eddsa_contract_rejects_hs256_alg_none_unknown_kid_expired_bad_iss_and_claim_mismatch() {
        let a = dev_auth();

        let make_raw_jwt = |hdr: serde_json::Value, pay: serde_json::Value, sig: &[u8]| {
            format!(
                "{}.{}.{}",
                URL_SAFE_NO_PAD.encode(hdr.to_string()),
                URL_SAFE_NO_PAD.encode(pay.to_string()),
                URL_SAFE_NO_PAD.encode(sig)
            )
        };

        let valid_user_claims = json!({
            "sub": "buyer-1",
            "role": "buyer",
            "iss": JWT_ISSUER,
            "exp": exp_in(60),
        });

        // HS256 token (both with matching kid and without kid) -> Unauthenticated.
        let hs256_tok = make_raw_jwt(
            json!({"alg": "HS256", "typ": "JWT", "kid": "user-dev-1"}),
            valid_user_claims.clone(),
            &[0xAB; 32],
        );
        let hs256_no_kid = make_raw_jwt(
            json!({"alg": "HS256", "typ": "JWT"}),
            valid_user_claims.clone(),
            &[0xAB; 32],
        );

        // alg: none (both empty sig and non-empty sig) -> Unauthenticated.
        let alg_none_empty = make_raw_jwt(
            json!({"alg": "none", "typ": "JWT", "kid": "user-dev-1"}),
            valid_user_claims.clone(),
            b"",
        );
        let alg_none_upper = make_raw_jwt(
            json!({"alg": "NONE", "typ": "JWT", "kid": "user-dev-1"}),
            valid_user_claims.clone(),
            &[0u8; 64],
        );

        // Unknown kid (signed with a real Ed25519 key) -> Unauthenticated.
        let unknown_kid_tok =
            sign_raw_eddsa(&WRONG_SEED, "unknown-kid-99", valid_user_claims.clone());

        // Expired token signed with real dev user key -> Unauthenticated.
        let dev_user_seed: [u8; 32] = URL_SAFE_NO_PAD
            .decode(DEV_USER_PRIVATE_KEY)
            .unwrap()
            .try_into()
            .unwrap();
        let expired_tok = sign_raw_eddsa(
            &dev_user_seed,
            "user-dev-1",
            json!({
                "sub": "buyer-1",
                "role": "buyer",
                "iss": JWT_ISSUER,
                "exp": exp_in(-5),
            }),
        );

        // Missing exp -> Unauthenticated.
        let missing_exp_tok = sign_raw_eddsa(
            &dev_user_seed,
            "user-dev-1",
            json!({
                "sub": "buyer-1",
                "role": "buyer",
                "iss": JWT_ISSUER,
            }),
        );

        // Wrong iss / missing iss -> Unauthenticated.
        let wrong_iss_tok = sign_raw_eddsa(
            &dev_user_seed,
            "user-dev-1",
            json!({
                "sub": "buyer-1",
                "role": "buyer",
                "iss": "evil-issuer",
                "exp": exp_in(60),
            }),
        );
        let missing_iss_tok = sign_raw_eddsa(
            &dev_user_seed,
            "user-dev-1",
            json!({
                "sub": "buyer-1",
                "role": "buyer",
                "exp": exp_in(60),
            }),
        );

        // Service token signed by chat-service with kid="chat-service" claiming service/sub="order-service"
        // (kid != service / kid != sub) -> Unauthenticated.
        let dev_chat_seed: [u8; 32] = URL_SAFE_NO_PAD
            .decode(DEV_CHAT_PRIVATE_KEY)
            .unwrap()
            .try_into()
            .unwrap();
        let kid_mismatch_both = sign_raw_eddsa(
            &dev_chat_seed,
            "chat-service",
            json!({
                "sub": "order-service",
                "role": "admin",
                "service": "order-service",
                "iss": JWT_ISSUER,
                "exp": exp_in(60),
            }),
        );
        let kid_mismatch_sub = sign_raw_eddsa(
            &dev_chat_seed,
            "chat-service",
            json!({
                "sub": "order-service",
                "role": "admin",
                "service": "chat-service",
                "iss": JWT_ISSUER,
                "exp": exp_in(60),
            }),
        );
        let kid_mismatch_svc = sign_raw_eddsa(
            &dev_chat_seed,
            "chat-service",
            json!({
                "sub": "chat-service",
                "role": "admin",
                "service": "order-service",
                "iss": JWT_ISSUER,
                "exp": exp_in(60),
            }),
        );

        for (case, tok) in [
            ("hs256_with_kid", hs256_tok),
            ("hs256_no_kid", hs256_no_kid),
            ("alg_none_empty", alg_none_empty),
            ("alg_none_upper", alg_none_upper),
            ("unknown_kid", unknown_kid_tok),
            ("expired", expired_tok),
            ("missing_exp", missing_exp_tok),
            ("wrong_iss", wrong_iss_tok),
            ("missing_iss", missing_iss_tok),
            ("kid_mismatch_both", kid_mismatch_both),
            ("kid_mismatch_sub", kid_mismatch_sub),
            ("kid_mismatch_svc", kid_mismatch_svc),
        ] {
            let err = a
                .authenticate(&md(&[bearer(&tok)]), "CreatePayment")
                .unwrap_err();
            assert_eq!(
                err.code(),
                tonic::Code::Unauthenticated,
                "case={case} must be Unauthenticated"
            );
        }
    }

    #[test]
    fn eddsa_contract_rejects_service_token_as_user_and_user_token_as_service() {
        let a = dev_auth();

        // 1. Service token passed to verify_user_token -> Unauthorized.
        assert!(matches!(
            a.verify_user_token(SERVICE_TOKEN_ORDER),
            Err(PaymentError::Unauthorized(_))
        ));

        // 2. User token passed to verify_service_token -> Unauthorized.
        assert!(matches!(
            a.verify_service_token(USER_TOKEN_BUYER),
            Err(PaymentError::Unauthorized(_))
        ));

        // 3. Service key used to sign a token WITHOUT `service` claim (impersonating a user) -> Unauthorized.
        let dev_order_seed: [u8; 32] = URL_SAFE_NO_PAD
            .decode(DEV_ORDER_PRIVATE_KEY)
            .unwrap()
            .try_into()
            .unwrap();
        let svc_key_no_svc_claim = sign_raw_eddsa(
            &dev_order_seed,
            "order-service",
            json!({
                "sub": "buyer-1",
                "role": "buyer",
                "iss": JWT_ISSUER,
                "exp": exp_in(60),
            }),
        );
        assert_eq!(
            a.authenticate(&md(&[bearer(&svc_key_no_svc_claim)]), "GetPayment")
                .unwrap_err()
                .code(),
            tonic::Code::Unauthenticated
        );

        // 4. User key used to sign a token WITH `service` claim (impersonating a service) -> Unauthorized.
        let dev_user_seed: [u8; 32] = URL_SAFE_NO_PAD
            .decode(DEV_USER_PRIVATE_KEY)
            .unwrap()
            .try_into()
            .unwrap();
        let user_key_with_svc_claim = sign_raw_eddsa(
            &dev_user_seed,
            "user-dev-1",
            json!({
                "sub": "order-service",
                "role": "admin",
                "service": "order-service",
                "iss": JWT_ISSUER,
                "exp": exp_in(60),
            }),
        );
        assert_eq!(
            a.authenticate(&md(&[bearer(&user_key_with_svc_claim)]), "CreatePayment")
                .unwrap_err()
                .code(),
            tonic::Code::Unauthenticated
        );

        // 5. Valid service token calling a user-only RPC -> PermissionDenied.
        assert_eq!(
            a.authenticate(&md(&[bearer(SERVICE_TOKEN_ORDER)]), "GetLedgerSummary")
                .unwrap_err()
                .code(),
            tonic::Code::PermissionDenied
        );
    }

    #[test]
    fn eddsa_contract_payment_self_signed_token_verifies_with_service_public_jwks_and_disallowed_on_inbound(
    ) {
        let a = dev_auth();

        let tok = sign_service_token(DEV_PAYMENT_PRIVATE_KEY, PAYMENT_SERVICE_IDENTITY)
            .expect("payment must sign its own EdDSA service token");

        // Verify header format strictly matches contract: {"alg":"EdDSA","typ":"JWT","kid":"payment-service"}
        let (h_b64, p_b64, _) = split_jwt(&tok).expect("3-part jwt");
        let hdr_json: serde_json::Value =
            serde_json::from_slice(&URL_SAFE_NO_PAD.decode(h_b64).unwrap()).unwrap();
        assert_eq!(hdr_json["alg"], "EdDSA");
        assert_eq!(hdr_json["typ"], "JWT");
        assert_eq!(hdr_json["kid"], "payment-service");

        let pay_json: serde_json::Value =
            serde_json::from_slice(&URL_SAFE_NO_PAD.decode(p_b64).unwrap()).unwrap();
        assert_eq!(pay_json["sub"], "payment-service");
        assert_eq!(pay_json["service"], "payment-service");
        assert_eq!(pay_json["role"], "admin");
        assert_eq!(pay_json["iss"], JWT_ISSUER);
        assert!(pay_json["jti"].as_str().is_some_and(|s| !s.is_empty()));

        // Verifies cleanly against `payment-service` key in SERVICE_PUBLIC_JWKS.
        let caller = a
            .verify_service_token(&tok)
            .expect("payment self-signed token must verify with SERVICE_PUBLIC_JWKS");
        assert!(caller.is_service);
        assert_eq!(caller.service, "payment-service");
        assert_eq!(caller.user_id, "payment-service");
        assert_eq!(caller.role, "admin");

        // payment-service is NOT in PaymentService's inbound allowlist -> PermissionDenied on CreatePayment.
        let err = a
            .authenticate(&md(&[bearer(&tok)]), "CreatePayment")
            .unwrap_err();
        assert_eq!(err.code(), tonic::Code::PermissionDenied);

        // chat-service (valid key, outside allowlist) -> PermissionDenied on CreatePayment.
        let chat_tok = sign_service_token(DEV_CHAT_PRIVATE_KEY, "chat-service").unwrap();
        let chat_err = a
            .authenticate(&md(&[bearer(&chat_tok)]), "CreatePayment")
            .unwrap_err();
        assert_eq!(chat_err.code(), tonic::Code::PermissionDenied);
    }

    #[test]
    fn eddsa_contract_fail_closed_on_dev_keys_without_allow_flag_and_missing_or_overlapping_keys() {
        // 1. Dev user JWKS rejected when allow_dev_keys=false.
        assert!(GrpcAuth::new(DEV_USER_PUBLIC_JWKS, &service_jwks(), false).is_err());

        // 2. Dev service JWKS rejected when allow_dev_keys=false.
        assert!(GrpcAuth::new(&user_jwks(), DEV_SERVICE_PUBLIC_JWKS, false).is_err());

        // 3. Even a single dev key mixed with prod keys under a renamed kid is rejected when allow_dev_keys=false.
        let prod_user_x = URL_SAFE_NO_PAD.encode(
            SigningKey::from_bytes(&USER_SEED)
                .verifying_key()
                .to_bytes(),
        );
        let mixed_jwks = json!({
            "keys": [
                {"kty": "OKP", "crv": "Ed25519", "alg": "EdDSA", "use": "sig", "kid": "prod-key-1", "x": prod_user_x},
                {"kty": "OKP", "crv": "Ed25519", "alg": "EdDSA", "use": "sig", "kid": "renamed-dev-key", "x": "xUQncI4mCDFtgbTZuRKYCxyxsSBnofqxcBGx-zvIQr8"}
            ]
        })
        .to_string();
        assert!(GrpcAuth::new(&mixed_jwks, &service_jwks(), false).is_err());
        assert!(GrpcAuth::new(&mixed_jwks, &service_jwks(), true).is_ok());

        // 4. Dev private key rejected when allow_dev_keys=false, accepted when true.
        assert!(validate_service_private_key(DEV_PAYMENT_PRIVATE_KEY, false).is_err());
        assert!(validate_service_private_key(DEV_PAYMENT_PRIVATE_KEY, true).is_ok());

        // 5. Missing / empty / invalid JWKS and private keys fail closed.
        assert!(GrpcAuth::new("", &service_jwks(), true).is_err());
        assert!(GrpcAuth::new(&user_jwks(), " ", true).is_err());
        assert!(GrpcAuth::new(r#"{"keys":[]}"#, &service_jwks(), true).is_err());
        assert!(validate_service_private_key("", true).is_err());
        assert!(validate_service_private_key("not-valid-base64!!!", true).is_err());
        assert!(validate_service_private_key(&URL_SAFE_NO_PAD.encode([1u8; 16]), true).is_err());

        // 6. Overlapping kid between USER_JWT_PUBLIC_JWKS and SERVICE_PUBLIC_JWKS is forbidden.
        let overlapping_user_jwks = jwks_from_seeds(&[("order-service", USER_SEED)]);
        assert!(GrpcAuth::new(&overlapping_user_jwks, &service_jwks(), false).is_err());
    }

    #[test]
    fn eddsa_supports_multiple_user_keys_for_rotation() {
        let seed_old = [0x41; 32];
        let seed_new = [0x42; 32];
        let multi_user_jwks = jwks_from_seeds(&[("user-k1", seed_old), ("user-k2", seed_new)]);
        let a = GrpcAuth::new(&multi_user_jwks, &service_jwks(), false).unwrap();

        for (kid, seed) in [("user-k1", seed_old), ("user-k2", seed_new)] {
            let tok = sign_raw_eddsa(
                &seed,
                kid,
                json!({
                    "sub": "buyer-rot",
                    "role": "buyer",
                    "iss": JWT_ISSUER,
                    "exp": exp_in(60),
                }),
            );
            let caller = a.authenticate(&md(&[bearer(&tok)]), "GetPayment").unwrap();
            assert_eq!(caller.user_id, "buyer-rot");
            assert!(!caller.is_service);
        }
    }

    #[test]
    fn spoofed_metadata_without_jwt_is_unauthenticated() {
        let m = md(&[
            ("x-user-id", "attacker".into()),
            ("x-user-role", "admin".into()),
            ("x-shop-id", "shop-b".into()),
        ]);
        for method in [
            "GetLedgerSummary",
            "GetSellerBalance",
            "GetPayment",
            "GetFeeConfig",
            "SetFeeConfig",
            "ListSellerLedger",
            "ImportCodReconciliation",
            "ListReconciliationRuns",
            "UpdatePaymentMethodConfig",
            "DecideRefundApproval",
            "AdjustCODShippingFee",
            "RequestSellerPayout",
            "ListSellerPayouts",
            "DecideSellerPayout",
        ] {
            let err = auth().authenticate(&m, method).unwrap_err();
            assert_eq!(err.code(), tonic::Code::Unauthenticated, "{method}");
        }
    }

    #[test]
    fn user_jwt_wins_over_metadata() {
        let exp = exp_in(60);
        let tok =
            sign_user_eddsa(json!({"sub":"seller-a","role":"seller","shop_id":"shop-a","exp":exp}));
        let m = md(&[
            bearer(tok),
            ("x-shop-id", "shop-b".into()),
            ("x-user-role", "admin".into()),
        ]);
        let c = auth().authenticate(&m, "GetSellerBalance").unwrap();
        assert_eq!(
            c,
            Caller {
                role: "seller".into(),
                user_id: "seller-a".into(),
                shop_id: "shop-a".into(),
                is_service: false,
                service: String::new(),
                exp: Some(exp),
            }
        );
    }

    #[test]
    fn service_tokens_are_verified_and_scoped() {
        let svc = |exp: i64| {
            sign_service_eddsa(
                "order-service",
                json!({"sub":"order-service","role":"admin","service":"order-service","exp":exp}),
            )
        };
        let a = auth();
        for method in [
            "CreatePayment",
            "GetPayment",
            "CancelPayment",
            "CreateRefund",
            "ListRefunds",
            "GetFeeConfig",
            "GetPaymentMethodConfigs",
            "AdjustCODShippingFee",
            "RecordReturnShippingFee",
        ] {
            let ok = a
                .authenticate(&md(&[bearer(svc(exp_in(60)))]), method)
                .unwrap();
            assert_eq!(ok.role, "admin", "{method}");
            assert!(ok.is_service, "{method}");
            // Service token must NEVER satisfy any staff capability even if its role claim is "admin".
            assert!(!ok.has_capability(CAP_PAYMENT_METHODS_READ));
            assert!(!ok.has_capability(CAP_PAYMENT_METHODS_WRITE));
            assert!(!ok.has_capability(CAP_REFUNDS_APPROVE));
            assert!(!ok.has_capability(CAP_LEDGER_READ));
            assert!(!ok.is_staff());
        }

        for method in [
            "GetLedgerSummary",
            "GetSellerBalance",
            "ReleaseEscrow",
            "RunReconciliation",
            "SubmitRefundBankAccount",
            "SettleRefund",
            "ListReconciliationQueue",
            "ResolveReconciliationItem",
            "SetFeeConfig",
            "ListSellerLedger",
            "ImportCodReconciliation",
            "ListReconciliationRuns",
            "ListReconciliationReports",
            "UpdatePaymentMethodConfig",
            "DecideRefundApproval",
            "RequestSellerPayout",
            "ListSellerPayouts",
            "DecideSellerPayout",
        ] {
            let denied = a
                .authenticate(&md(&[bearer(svc(exp_in(60)))]), method)
                .unwrap_err();
            assert_eq!(denied.code(), tonic::Code::PermissionDenied, "{method}");
        }

        let wrong_key_svc = sign_raw_eddsa(
            &WRONG_SEED,
            "order-service",
            json!({
                "sub": "order-service",
                "role": "admin",
                "service": "order-service",
                "iss": JWT_ISSUER,
                "exp": exp_in(60),
            }),
        );
        let user_key_svc = sign_raw_eddsa(
            &USER_SEED,
            USER_KID,
            json!({
                "sub": "order-service",
                "role": "admin",
                "service": "order-service",
                "iss": JWT_ISSUER,
                "exp": exp_in(60),
            }),
        );

        for (name, tok) in [
            ("wrong key", wrong_key_svc),
            ("expired", svc(exp_in(-5))),
            ("user key", user_key_svc),
            ("garbage", "a.b.c".to_string()),
        ] {
            let err = a
                .authenticate(&md(&[bearer(tok)]), "GetPayment")
                .unwrap_err();
            assert_eq!(err.code(), tonic::Code::Unauthenticated, "{name}");
        }
    }

    #[test]
    fn authenticate_optional_handles_public_valid_and_invalid_tokens() {
        let a = auth();
        // Missing header -> public caller (Ok(None)).
        assert_eq!(
            a.authenticate_optional(&MetadataMap::new(), "GetPaymentMethodConfigs")
                .unwrap(),
            None
        );

        // Valid staff JWT -> Ok(Some(caller)).
        let ops_tok = sign_user_eddsa(json!({"sub":"ops-1","role":"ops","exp":exp_in(60)}));
        let ops = a
            .authenticate_optional(&md(&[bearer(ops_tok)]), "GetPaymentMethodConfigs")
            .unwrap()
            .expect("authenticated caller");
        assert!(ops.has_capability(CAP_PAYMENT_METHODS_READ));
        assert!(ops.has_capability(CAP_PAYMENT_METHODS_WRITE));

        // Valid service token -> Ok(Some(service caller)), zero capabilities.
        let svc_tok = sign_service_eddsa(
            "order-service",
            json!({"sub":"order-service","role":"admin","service":"order-service","exp":exp_in(60)}),
        );
        let svc = a
            .authenticate_optional(&md(&[bearer(svc_tok)]), "GetPaymentMethodConfigs")
            .unwrap()
            .expect("service caller");
        assert!(svc.is_service);
        assert!(!svc.has_capability(CAP_PAYMENT_METHODS_READ));

        // Invalid token -> rejected as Unauthenticated (never silently downgraded to public).
        let err = a
            .authenticate_optional(&md(&[bearer("bad.tok.val")]), "GetPaymentMethodConfigs")
            .unwrap_err();
        assert_eq!(err.code(), tonic::Code::Unauthenticated);
    }

    #[test]
    fn f9_capability_matrix_matches_shared_json_across_all_6_staff_roles_and_non_staff() {
        // Verify exact 6 staff roles from pkg/common/auth/capabilities.json.
        let expected_roles = [
            "super_admin",
            "admin",
            "moderator",
            "cskh",
            "accountant",
            "ops",
        ];
        assert_eq!(staff_roles(), expected_roles);

        // Parse capabilities.json independently to ensure zero drift.
        let raw: serde_json::Value =
            serde_json::from_str(CAPABILITIES_JSON).expect("valid capabilities.json");
        let caps_obj = raw["capabilities"].as_object().expect("capabilities map");

        // Table of all 11 payment capabilities × expected allowed roles.
        let expected_payment_matrix: &[(&str, &[&str])] = &[
            (
                CAP_FEES_PAYMENT_READ,
                &["super_admin", "admin", "accountant", "ops"],
            ),
            (
                CAP_FEES_PAYMENT_WRITE,
                &["super_admin", "admin", "accountant"],
            ),
            (
                CAP_LEDGER_READ,
                &["super_admin", "admin", "accountant", "ops"],
            ),
            (
                CAP_RECONCILIATION_WRITE,
                &["super_admin", "admin", "accountant"],
            ),
            (CAP_ESCROW_RELEASE, &["super_admin", "admin", "accountant"]),
            (
                CAP_REFUNDS_READ,
                &["super_admin", "admin", "cskh", "accountant", "ops"],
            ),
            (
                CAP_REFUNDS_CREATE,
                &["super_admin", "admin", "cskh", "accountant"],
            ),
            (CAP_REFUNDS_APPROVE, &["super_admin", "admin", "accountant"]),
            (CAP_REFUNDS_SETTLE, &["super_admin", "admin", "accountant"]),
            (
                CAP_PAYOUTS_READ,
                &["super_admin", "admin", "accountant", "ops"],
            ),
            (CAP_PAYOUTS_DECIDE, &["super_admin", "admin", "accountant"]),
            (
                CAP_PAYMENT_METHODS_READ,
                &["super_admin", "admin", "accountant", "ops"],
            ),
            (
                CAP_PAYMENT_METHODS_WRITE,
                &["super_admin", "admin", "accountant", "ops"],
            ),
        ];

        for &(cap, allowed_roles) in expected_payment_matrix {
            // Confirm capabilities.json itself matches our expected table.
            let json_roles: HashSet<&str> = caps_obj
                .get(cap)
                .unwrap_or_else(|| panic!("missing capability {cap} in capabilities.json"))
                .as_array()
                .expect("array of roles")
                .iter()
                .map(|v| v.as_str().expect("role string"))
                .collect();
            let expected_set: HashSet<&str> = allowed_roles.iter().copied().collect();
            assert_eq!(
                json_roles, expected_set,
                "drift in capabilities.json for {cap}"
            );

            // Check every one of the 6 staff roles (positive & negative).
            for role in expected_roles {
                let caller = Caller {
                    role: role.to_string(),
                    user_id: format!("u-{role}"),
                    shop_id: String::new(),
                    is_service: false,
                    service: String::new(),
                    exp: Some(exp_in(60)),
                };
                let should_allow = expected_set.contains(role);
                assert_eq!(
                    caller.has_capability(cap),
                    should_allow,
                    "role={role} cap={cap} expected={should_allow}"
                );
                assert_eq!(role_has_capability(role, cap), should_allow);
                assert!(caller.is_staff());
            }

            // Non-staff roles (buyer, seller, unknown) and service tokens MUST always be denied.
            for non_staff in ["buyer", "seller", "", "unknown_role"] {
                let caller = Caller {
                    role: non_staff.to_string(),
                    user_id: "u-non-staff".to_string(),
                    shop_id: "shop-1".to_string(),
                    is_service: false,
                    service: String::new(),
                    exp: Some(exp_in(60)),
                };
                assert!(
                    !caller.has_capability(cap),
                    "non-staff role={non_staff} must be denied {cap}"
                );
                assert!(!caller.is_staff());
            }

            // Service token carrying role="super_admin" MUST STILL be denied every capability (F9).
            let svc_caller = Caller {
                role: "super_admin".to_string(),
                user_id: "order-service".to_string(),
                shop_id: String::new(),
                is_service: true,
                service: "order-service".to_string(),
                exp: Some(exp_in(60)),
            };
            assert!(
                !svc_caller.has_capability(cap),
                "service token must NEVER satisfy {cap}"
            );
            assert!(!svc_caller.is_staff());
        }
    }

    #[test]
    fn rejects_empty_jwks() {
        assert!(GrpcAuth::new("", &service_jwks(), false).is_err());
        assert!(GrpcAuth::new(&user_jwks(), " ", false).is_err());
    }

    #[test]
    fn authenticate_header_rejects_service_token_on_sse() {
        let a = auth();
        let buyer_tok = sign_user_eddsa(json!({"sub":"buyer-1","role":"buyer","exp":exp_in(60)}));
        let caller = a
            .authenticate_header(Some(&format!("Bearer {buyer_tok}")), "PaymentEventsSse")
            .unwrap();
        assert_eq!(caller.role, "buyer");
        assert_eq!(caller.user_id, "buyer-1");

        let svc_tok = sign_service_eddsa(
            "order-service",
            json!({"sub":"order-service","role":"admin","service":"order-service","exp":exp_in(60)}),
        );
        let err = a
            .authenticate_header(Some(&format!("Bearer {svc_tok}")), "PaymentEventsSse")
            .unwrap_err();
        assert!(matches!(err, PaymentError::Forbidden(_)));

        let missing = a.authenticate_header(None, "PaymentEventsSse").unwrap_err();
        assert!(matches!(missing, PaymentError::Unauthorized(_)));
    }

    #[test]
    fn require_payment_read_access_enforces_ownership_and_capabilities() {
        use crate::domain::{PaymentRecord, ShopAllocationRecord};
        use chrono::Utc;
        use uuid::Uuid;

        let now = Utc::now();
        let payment_id = Uuid::new_v4();
        let pwa = PaymentWithAllocations {
            payment: PaymentRecord {
                id: payment_id,
                order_group_id: "grp-1".into(),
                order_id: "ord-1".into(),
                user_id: "buyer-owner".into(),
                method: "VIETQR".into(),
                provider: "mock".into(),
                amount_vnd: 250_000,
                status: "pending".into(),
                provider_tx_id: None,
                provider_order_code: "NM-1".into(),
                qr_code: None,
                qr_url: None,
                pay_url: None,
                idempotency_key: None,
                expires_at: None,
                paid_at: None,
                trace_id: "trace-1".into(),
                sales_channel: "MARKETPLACE".into(),
                storefront_shop_id: String::new(),
                created_at: now,
                updated_at: now,
            },
            allocations: vec![ShopAllocationRecord {
                id: Uuid::new_v4(),
                payment_id,
                order_id: "ord-1".into(),
                shop_id: "shop-a".into(),
                subtotal_vnd: 220_000,
                commission_vnd: 11_000,
                shipping_fee_vnd: 30_000,
                platform_discount_vnd: 0,
                escrow_status: "pending".into(),
                settled_at: None,
                released_at: None,
                tracking_code: None,
                carrier_code: None,
                order_code: None,
                cod_reconciled_at: None,
                cod_reconciliation_run_id: None,
                sales_channel: "MARKETPLACE".into(),
                storefront_shop_id: String::new(),
                buyer_return_fee_vnd: 0,
                created_at: now,
            }],
            awaiting_topup: None,
        };

        let buyer_owner = Caller {
            role: "buyer".into(),
            user_id: "buyer-owner".into(),
            ..Default::default()
        };
        assert_eq!(
            resolve_payment_read_scope(&buyer_owner, &pwa).unwrap(),
            PaymentViewScope::BuyerOwner
        );

        let other_buyer = Caller {
            role: "buyer".into(),
            user_id: "buyer-other".into(),
            ..Default::default()
        };
        assert!(matches!(
            require_payment_read_access(&other_buyer, &pwa),
            Err(PaymentError::Forbidden(_))
        ));

        let seller_with_alloc = Caller {
            role: "seller".into(),
            user_id: "seller-u1".into(),
            shop_id: "shop-a".into(),
            ..Default::default()
        };
        assert_eq!(
            resolve_payment_read_scope(&seller_with_alloc, &pwa).unwrap(),
            PaymentViewScope::SellerAllocation {
                shop_id: "shop-a".into(),
            }
        );

        let seller_without_alloc = Caller {
            role: "seller".into(),
            user_id: "seller-u2".into(),
            shop_id: "shop-b".into(),
            ..Default::default()
        };
        assert!(matches!(
            require_payment_read_access(&seller_without_alloc, &pwa),
            Err(PaymentError::Forbidden(_))
        ));

        let seller_as_buyer = Caller {
            role: "seller".into(),
            user_id: "buyer-owner".into(),
            shop_id: "shop-other".into(),
            ..Default::default()
        };
        assert_eq!(
            resolve_payment_read_scope(&seller_as_buyer, &pwa).unwrap(),
            PaymentViewScope::BuyerOwner
        );

        // Staff with `refunds.read` or `ledger.read` get Full scope.
        for staff_role in ["super_admin", "admin", "cskh", "accountant", "ops"] {
            let staff = Caller {
                role: staff_role.into(),
                user_id: format!("u-{staff_role}"),
                ..Default::default()
            };
            assert_eq!(
                resolve_payment_read_scope(&staff, &pwa).unwrap(),
                PaymentViewScope::Full,
                "role={staff_role}"
            );
        }

        // `moderator` lacks both `refunds.read` and `ledger.read`:
        // - Accessing ANOTHER user's payment -> Forbidden
        // - Accessing OWN payment (moderator shopping as buyer) -> BuyerOwner (p3 item 3)
        let moderator_other = Caller {
            role: "moderator".into(),
            user_id: "mod-1".into(),
            ..Default::default()
        };
        assert!(matches!(
            require_payment_read_access(&moderator_other, &pwa),
            Err(PaymentError::Forbidden(_))
        ));

        let moderator_owner = Caller {
            role: "moderator".into(),
            user_id: "buyer-owner".into(),
            ..Default::default()
        };
        assert_eq!(
            resolve_payment_read_scope(&moderator_owner, &pwa).unwrap(),
            PaymentViewScope::BuyerOwner
        );

        // Any other non-capability role owning the payment also gets BuyerOwner,
        // while non-owners of every non-capability role are denied.
        for role in ["moderator", "buyer", "seller", "support_readonly", ""] {
            let own = Caller {
                role: role.into(),
                user_id: "buyer-owner".into(),
                shop_id: "shop-unrelated".into(),
                ..Default::default()
            };
            assert_eq!(
                resolve_payment_read_scope(&own, &pwa).unwrap(),
                PaymentViewScope::BuyerOwner,
                "owner with role={role} must get BuyerOwner"
            );

            let stranger = Caller {
                role: role.into(),
                user_id: "stranger-99".into(),
                shop_id: "shop-unrelated".into(),
                ..Default::default()
            };
            assert!(
                matches!(
                    require_payment_read_access(&stranger, &pwa),
                    Err(PaymentError::Forbidden(_))
                ),
                "non-owner with role={role} must be Forbidden"
            );
        }

        let service_caller = Caller {
            role: "service".into(),
            user_id: "order-service".into(),
            is_service: true,
            ..Default::default()
        };
        assert_eq!(
            resolve_payment_read_scope(&service_caller, &pwa).unwrap(),
            PaymentViewScope::Full
        );

        assert!(matches!(
            require_payment_read_access(&Caller::default(), &pwa),
            Err(PaymentError::Forbidden(_))
        ));
    }

    #[test]
    fn p4_item_m_service_tokens_enforce_per_rpc_caller_allowlist() {
        let a = auth();
        let make_svc = |svc_name: &str| {
            sign_service_eddsa(
                svc_name,
                json!({
                    "sub": svc_name,
                    "role": "admin",
                    "service": svc_name,
                    "exp": exp_in(60),
                }),
            )
        };

        for method in [
            "CreatePayment",
            "GetPayment",
            "CancelPayment",
            "CreateRefund",
            "ListRefunds",
            "GetFeeConfig",
            "GetPaymentMethodConfigs",
            "AdjustCODShippingFee",
            "RecordReturnShippingFee",
        ] {
            // Only `order-service` is authorized to call PaymentService internal RPCs.
            let ok = a
                .authenticate(&md(&[bearer(make_svc("order-service"))]), method)
                .unwrap_or_else(|e| panic!("order-service must be allowed on {method}: {e}"));
            assert!(ok.is_service);

            // Other services in SERVICE_PUBLIC_JWKS MUST be rejected with PermissionDenied.
            for other_svc in [
                "shipping-service",
                "product-service",
                "notification-service",
                "promotion-service",
                "user-service",
                "cart-service",
                "chat-service",
                "payment-service",
                "gateway",
            ] {
                let err = a
                    .authenticate(&md(&[bearer(make_svc(other_svc))]), method)
                    .unwrap_err();
                assert_eq!(
                    err.code(),
                    tonic::Code::PermissionDenied,
                    "service={other_svc} must be denied on {method}"
                );
            }
        }
    }
}
