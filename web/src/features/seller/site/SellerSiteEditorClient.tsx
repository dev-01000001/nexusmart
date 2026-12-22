"use client";

import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpToLine,
  Code2,
  ExternalLink,
  Eye,
  EyeOff,
  GripVertical,
  History,
  MoreHorizontal,
  Plus,
  Redo2,
  RotateCcw,
  Trash2,
  Undo2,
} from "lucide-react";
import { toast } from "sonner";
import {
  EmptyState,
  ErrorState,
  IndexRowCard,
  IndexTable,
  SingleMediaUploadButton,
  StatusBadge,
  siteStatusTone,
} from "@/components/app";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useSidebar } from "@/components/ui/sidebar";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import type { CategoryInfo, Product } from "@/data/products";
import type { Voucher } from "@/data/vouchers";
import { api, ApiError } from "@/lib/api";
import { formatDateTimeVi } from "@/lib/format";
import type { GatewayCollection, GatewaySitePage } from "@/lib/gateway-types";
import type { SiteDomainDTO } from "@/lib/site/domains";
import type { SitePublishOutcome, SiteReview } from "@/lib/site/review";
import { SITE_UI_FONT_STACKS, isDarkHex } from "@/lib/site/theme";
import { SITE_FONT_LABELS } from "@/lib/site/types";
import { cn } from "@/lib/utils";
import { PLATFORM_TEMPLATES, cloneTemplateConfigForShop } from "@/features/site/templateCatalog";
import { useSellerContext } from "@/features/seller/SellerShell";
import { endsWithSentencePunctuation } from "@/features/seller/sellerHelpers";
import { SELLER_SIDEBAR_STORAGE_KEY } from "@/features/seller/shell/sellerNav";
import type { GwCategory, GwSellerProduct, GwSellerShop } from "@/features/seller/sellerApiTypes";
import type {
  CartPageConfig,
  CatalogPageConfig,
  GwSite,
  GwSiteVersion,
  InfoPageConfig,
  PdpPageConfig,
  PlatformTemplateDTO,
  SiteArchetype,
  SiteCardStyle,
  SiteCartLayout,
  SiteCatalogLayout,
  SiteContainerWidth,
  SiteDensity,
  SiteFontFamily,
  SiteFooterStyle,
  SiteHeaderStyle,
  SiteInfoLayout,
  SiteLayoutConfig,
  SitePdpGalleryStyle,
  SitePdpLayout,
  SiteSectionV2,
  SiteSectionV2Type,
  SiteTemplateConfig,
  SiteThemeV2,
  TemplatePageKey,
} from "./siteEditorTypes";
import {
  ARCHETYPE_OPTIONS,
  CARD_STYLE_OPTIONS,
  CART_LAYOUT_OPTIONS,
  CATALOG_LAYOUT_OPTIONS,
  CONTAINER_WIDTH_OPTIONS,
  DEFAULT_ACCENT_COLOR,
  DENSITY_OPTIONS,
  FOOTER_STYLE_OPTIONS,
  HEADER_STYLE_OPTIONS,
  INFO_LAYOUT_OPTIONS,
  MAX_TOTAL_SECTIONS,
  PDP_GALLERY_OPTIONS,
  PDP_LAYOUT_OPTIONS,
  QUICK_MEDIA_ASSETS,
  SECTION_V2_TYPE_META,
  SECTION_VARIANT_LABELS,
  TEMPLATE_PAGE_TABS,
  THEME_PRESETS,
  buildCleanTemplateConfigPayload,
  checkThemeContrast,
  checkUnsafeText,
  countAllSections,
  createDefaultTemplateConfig,
  createSectionV2Template,
  formatContrastRatio,
  getPageSections,
  getSectionHeadingPreview,
  getSiteStatusMeta,
  isValidHexColor,
  normalizeSubdomainInput,
  pickContrastingAccentText,
  setPageSections,
  suggestSubdomainForShop,
  validateImageUrlStrict,
  validateSubdomainClient,
  validateTemplateDraftClient,
} from "./siteEditorUtils";
import { AddSectionPicker } from "./AddSectionPicker";
import {
  canRedoHistory,
  canUndoHistory,
  createEditorHistory,
  editorHistoryReducer,
  resolveHistoryShortcutAction,
  shouldIgnoreHistoryShortcutTarget,
} from "./editorHistory";
import { buildPreviewStorefrontDataset } from "./previewData";
import { previewSelectableSections } from "./previewSectionSelect";
import {
  adjacentSectionIdAfterDelete,
  insertSectionAt,
  moveSection,
  resolveDefaultInsertIndex,
  resolveDropTargetIndex,
} from "./sectionListOps";
import {
  buildSaveDraftRequestBody,
  createDraftSnapshot,
  hasUnsavedEditorEdits,
  isDraftDirty,
  resolveDefaultPreviewDevice,
  resolveNavigationInterceptTarget,
  type DraftSnapshot,
  type EditorTab,
} from "./siteEditorState";
import { SiteReviewNotice } from "./SiteReviewNotice";
import { PreviewToolbar } from "./PreviewToolbar";
import { navPlanAddPageToHeader } from "./navEditorUtils";
import { SectionEditorPanel } from "./SectionEditorPanel";
import { SellerSiteDomainsSection } from "./SellerSiteDomainsSection";
import { SitePreviewContent } from "./SitePreviewContent";
import { SitePreviewFrame, type DevicePreviewWidth } from "./SitePreviewFrame";
import { SiteNavigationEditor } from "./SiteNavigationEditor";
import { SiteSeoEditor } from "./SiteSeoEditor";
import { TemplateCodeEditorTab } from "./TemplateCodeEditorTab";
import { TemplateGalleryTab } from "./TemplateGalleryTab";
import { buildPublicSiteUrl } from "./siteSummary";

export type { EditorTab };

const DEFAULT_SELECT_VALUE = "__default__";

const SITE_FONT_OPTIONS: ReadonlyArray<{
  value: SiteFontFamily;
  label: string;
  stack: string;
}> = (Object.keys(SITE_UI_FONT_STACKS) as SiteFontFamily[]).map((fontKey) => ({
  value: fontKey,
  label: SITE_FONT_LABELS[fontKey] ?? fontKey,
  stack: SITE_UI_FONT_STACKS[fontKey],
}));

interface SitePublishResult {
  site: GwSite | null;
  version: GwSiteVersion | null;
  outcome: SitePublishOutcome;
  review: SiteReview | null;
}

export interface SellerSiteEditorClientProps {
  initialSite: GwSite | null;
  initialShop: GwSellerShop | null;
  initialReview: SiteReview | null;
  initialVersions: GwSiteVersion[];
  initialDomains?: SiteDomainDTO[];
  initialTemplates?: PlatformTemplateDTO[];
  domainsLoadError?: string | null;
  initialTab?: EditorTab;
  initialCustomizeSection?: "theme" | "sections";
  initialAddPageSlug?: string;
  products: GwSellerProduct[];
  categories: GwCategory[];
  previewProducts?: Product[];
  previewCategories?: CategoryInfo[];
  previewVouchers?: Voucher[];
  previewHasFlashSale?: boolean;
  collections?: GatewayCollection[];
  sitePages?: GatewaySitePage[];
  collectionProductsBySlug?: Record<string, Product[]>;
  rootDomain: string;
  requestHost: string;
  requestProto: string;
  loadError: string | null;
}

export function SellerSiteEditorClient({
  initialSite,
  initialShop,
  initialReview,
  initialVersions,
  initialDomains = [],
  initialTemplates,
  domainsLoadError = null,
  initialTab,
  initialCustomizeSection = "theme",
  initialAddPageSlug,
  products,
  categories,
  previewProducts = [],
  previewCategories = [],
  previewVouchers = [],
  previewHasFlashSale,
  collections = [],
  sitePages = [],
  collectionProductsBySlug,
  rootDomain,
  requestHost,
  requestProto,
  loadError,
}: SellerSiteEditorClientProps) {
  const router = useRouter();
  const { shop: shellShop, showToast } = useSellerContext();
  const { setOpen } = useSidebar();
  const setOpenRef = useRef(setOpen);
  setOpenRef.current = setOpen;

  // Collapse SellerShell left navigation to icon rail while in Site Studio (A7)
  useEffect(() => {
    let prevStored: string | null = null;
    try {
      prevStored = window.localStorage.getItem(SELLER_SIDEBAR_STORAGE_KEY);
    } catch {
      // Ignore storage access errors
    }

    setOpenRef.current(false);

    try {
      if (prevStored === null) {
        window.localStorage.removeItem(SELLER_SIDEBAR_STORAGE_KEY);
      } else {
        window.localStorage.setItem(SELLER_SIDEBAR_STORAGE_KEY, prevStored);
      }
    } catch {
      // Ignore storage access errors
    }

    return () => {
      const isDesktop =
        typeof window !== "undefined" && window.matchMedia("(min-width: 1024px)").matches;
      if (isDesktop && prevStored !== "false") {
        setOpenRef.current(true);
        try {
          if (prevStored === null) {
            window.localStorage.removeItem(SELLER_SIDEBAR_STORAGE_KEY);
          } else {
            window.localStorage.setItem(SELLER_SIDEBAR_STORAGE_KEY, prevStored);
          }
        } catch {
          // Ignore storage access errors
        }
      }
    };
  }, []);

  const activeShop = initialShop ?? shellShop;

  const templates = useMemo<PlatformTemplateDTO[]>(
    () =>
      initialTemplates && initialTemplates.length > 0 ? initialTemplates : [...PLATFORM_TEMPLATES],
    [initialTemplates]
  );

  const resolvedInitialTab: EditorTab = initialTab ?? (initialSite ? "customize" : "templates");
  const [site, setSite] = useState<GwSite | null>(initialSite);
  const [review, setReview] = useState<SiteReview | null>(initialReview);
  useEffect(() => setReview(initialReview), [initialReview]);
  const [versions, setVersions] = useState<GwSiteVersion[]>(initialVersions);
  const [domains, setDomains] = useState<SiteDomainDTO[]>(initialDomains);
  const [activeTab, setActiveTab] = useState<EditorTab>(resolvedInitialTab);
  const [openAccordions, setOpenAccordions] = useState<string[]>(() =>
    initialCustomizeSection === "sections" ? ["sections"] : ["colors", "brand-font", "sections"]
  );

  useEffect(() => {
    setDomains(initialDomains);
  }, [initialDomains]);

  useEffect(() => {
    setActiveTab(resolvedInitialTab);
  }, [resolvedInitialTab]);

  const handledAddPageSlugRef = useRef<string | null>(null);

  const [initialBaseline] = useState<{ subdomain: string; config: SiteTemplateConfig }>(() => {
    const initSub = initialSite?.subdomain || suggestSubdomainForShop(activeShop);
    const initCfg =
      initialSite?.draft_config ??
      createDefaultTemplateConfig(activeShop?.name ?? "", activeShop?.description ?? "");
    return { subdomain: initSub, config: initCfg };
  });
  const [initialDraft] = useState<DraftSnapshot>(() =>
    createDraftSnapshot(initialBaseline.subdomain, initialBaseline.config)
  );
  const [subdomain, setSubdomain] = useState<string>(() => initialBaseline.subdomain);
  const [configHistory, dispatchHistory] = useReducer(
    editorHistoryReducer<SiteTemplateConfig>,
    initialBaseline.config,
    createEditorHistory
  );
  const config = configHistory.present;
  const presentTagRef = useRef<string | null>(configHistory.presentTag);
  presentTagRef.current = configHistory.presentTag;
  const canUndo = canUndoHistory(configHistory);
  const canRedo = canRedoHistory(configHistory);

  const pushConfig = useCallback(
    (
      next: SiteTemplateConfig | ((prev: SiteTemplateConfig) => SiteTemplateConfig),
      coalesceKey?: string,
      tag?: string
    ) => {
      dispatchHistory({ type: "push", next, coalesceKey, tag, now: Date.now() });
    },
    []
  );
  const resetConfigHistory = useCallback((present: SiteTemplateConfig) => {
    dispatchHistory({ type: "reset", present });
  }, []);
  const replaceConfigPresent = useCallback((present: SiteTemplateConfig) => {
    dispatchHistory({ type: "replacePresent", present });
  }, []);

  const [savedDraft, setSavedDraft] = useState<DraftSnapshot | null>(() =>
    initialSite ? createDraftSnapshot(initialBaseline.subdomain, initialBaseline.config) : null
  );

  const [sectionPageKey, setSectionPageKey] = useState<TemplatePageKey>("home");
  const [selectedSectionId, setSelectedSectionId] = useState<string | null>(
    () => initialSite?.draft_config?.sections[0]?.id ?? "hero-main"
  );
  const [addSectionInsertIndex, setAddSectionInsertIndex] = useState<number | null>(null);
  const [draggingSectionIdx, setDraggingSectionIdx] = useState<number | null>(null);
  const [dropIndicator, setDropIndicator] = useState<{
    index: number;
    position: "before" | "after";
  } | null>(null);
  const sectionEditorContainerRef = useRef<HTMLDivElement | null>(null);
  const [scrollEditorNonce, setScrollEditorNonce] = useState<number>(0);

  // Shared live preview state for Customize split workspace
  const [previewPage, setPreviewPage] = useState<TemplatePageKey>("home");
  const [previewDevice, setPreviewDevice] = useState<DevicePreviewWidth>("1440");
  const userSelectedDeviceRef = useRef(false);

  const handlePreviewDeviceChange = (next: DevicePreviewWidth) => {
    userSelectedDeviceRef.current = true;
    setPreviewDevice(next);
  };

  // U10: Default to mobile (390px) preview on narrow screens after mount to avoid hydration mismatch
  useEffect(() => {
    if (userSelectedDeviceRef.current) return;
    const defaultDevice = resolveDefaultPreviewDevice(window.innerWidth);
    if (defaultDevice !== "1440") {
      setPreviewDevice(defaultDevice);
    }
  }, []);

  // G3c: One-time shortcut from content page editor (?tab=navigation&add_page=<slug>)
  useEffect(() => {
    if (loadError) return;
    const targetSlug = initialAddPageSlug?.trim();
    if (!targetSlug) return;
    if (handledAddPageSlugRef.current === targetSlug) return;
    handledAddPageSlugRef.current = targetSlug;

    const plan = navPlanAddPageToHeader(config.navigation?.header, sitePages, targetSlug);
    if (plan.status === "not_found") {
      toast.error("Không tìm thấy trang nội dung này. Kiểm tra lại trong mục Trang nội dung.");
    } else if (plan.status === "duplicate") {
      toast("Trang này đã có trong menu đầu trang.");
    } else if (plan.status === "full") {
      toast.error(
        `Menu đầu trang đã đủ tối đa ${plan.maxLinks} mục. Vui lòng xóa bớt một mục rồi thử lại.`
      );
    } else {
      pushConfig((prev) => ({
        ...prev,
        navigation: {
          header: plan.nextHeader,
          footer_columns: prev.navigation?.footer_columns ?? [],
        },
      }));
      setFormError(null);
      toast.success(
        `Đã thêm “${plan.pageTitle}” vào menu đầu trang. Chọn Xuất bản để cập nhật website.`
      );
    }
    setActiveTab("navigation");
    router.replace("/seller/site?tab=navigation", { scroll: false });
  }, [config.navigation?.header, initialAddPageSlug, loadError, pushConfig, router, sitePages]);

  // U2 & U7: Scroll section editor panel into view after accordion opens or new section is inserted
  useEffect(() => {
    if (scrollEditorNonce === 0) return;
    const rafId = window.requestAnimationFrame(() => {
      sectionEditorContainerRef.current?.scrollIntoView({ block: "nearest" });
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [scrollEditorNonce]);

  const dirty = useMemo(
    () => isDraftDirty(savedDraft, { subdomain, config }),
    [savedDraft, subdomain, config]
  );
  // R1: Only warn/guard when edits were actually made relative to savedDraft (or initialDraft for new sites)
  const hasUnsavedEdits = useMemo(
    () => hasUnsavedEditorEdits(savedDraft, initialDraft, { subdomain, config }),
    [savedDraft, initialDraft, subdomain, config]
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [savingDraft, setSavingDraft] = useState<boolean>(false);
  const [applyingTemplateId, setApplyingTemplateId] = useState<string | null>(null);
  const [undoingTemplate, setUndoingTemplate] = useState<boolean>(false);
  const undoingTemplateRef = useRef<boolean>(false);
  const applyUndoToastIdRef = useRef<string | number | null>(null);
  const deleteSectionToastIdRef = useRef<string | number | null>(null);
  const [publishing, setPublishing] = useState<boolean>(false);
  const [publishOpen, setPublishOpen] = useState<boolean>(false);
  const [publishNote, setPublishNote] = useState<string>("");
  const [rollbackTarget, setRollbackTarget] = useState<GwSiteVersion | null>(null);
  const [rollbackNote, setRollbackNote] = useState<string>("");
  const [rollingBackId, setRollingBackId] = useState<string | null>(null);
  const [discardOpen, setDiscardOpen] = useState<boolean>(false);
  const [pendingNavigationHref, setPendingNavigationHref] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (applyUndoToastIdRef.current !== null) {
        toast.dismiss(applyUndoToastIdRef.current);
        applyUndoToastIdRef.current = null;
      }
      if (deleteSectionToastIdRef.current !== null) {
        toast.dismiss(deleteSectionToastIdRef.current);
        deleteSectionToastIdRef.current = null;
      }
    };
  }, []);

  const handleUndo = useCallback(() => {
    dispatchHistory({ type: "undo" });
    setFormError(null);
  }, []);

  const handleRedo = useCallback(() => {
    dispatchHistory({ type: "redo" });
    setFormError(null);
  }, []);

  const hasOpenLocalDialog =
    publishOpen ||
    rollbackTarget !== null ||
    discardOpen ||
    pendingNavigationHref !== null ||
    addSectionInsertIndex !== null;

  // U5: Keyboard shortcuts for undo/redo (ignored in inputs/textareas/selects/contenteditable & dialogs)
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const action = resolveHistoryShortcutAction({
        key: event.key,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
        isComposing: event.isComposing,
      });
      if (!action) return;
      if (hasOpenLocalDialog) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;

      const activeEl =
        (event.target instanceof HTMLElement ? event.target : null) ??
        (document.activeElement instanceof HTMLElement ? document.activeElement : null);
      if (
        activeEl &&
        shouldIgnoreHistoryShortcutTarget({
          tagName: activeEl.tagName,
          isContentEditable:
            activeEl.isContentEditable ||
            Boolean(activeEl.closest("[contenteditable]:not([contenteditable='false'])")),
        })
      ) {
        return;
      }

      if (action === "undo" && canUndo) {
        event.preventDefault();
        handleUndo();
      } else if (action === "redo" && canRedo) {
        event.preventDefault();
        handleRedo();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [hasOpenLocalDialog, canUndo, canRedo, handleUndo, handleRedo]);

  // B2 + R1: Browser reload/close guard only when seller actually made unsaved edits
  useEffect(() => {
    if (!hasUnsavedEdits) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, [hasUnsavedEdits]);

  // B2 + R1 + R2: In-page link navigation guard (capture phase) when there are unsaved edits
  useEffect(() => {
    if (!hasUnsavedEdits) return;
    const handleDocumentClick = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest("a[href]");
      if (!(anchor instanceof HTMLAnchorElement)) return;
      const nextHref = resolveNavigationInterceptTarget({
        dirty: hasUnsavedEdits,
        href: anchor.getAttribute("href"),
        currentOrigin: window.location.origin,
        currentHref: window.location.href,
        target: anchor.getAttribute("target"),
        download: anchor.hasAttribute("download"),
        button: event.button,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
        defaultPrevented: event.defaultPrevented,
      });
      if (!nextHref) return;
      event.preventDefault();
      event.stopPropagation();
      setPendingNavigationHref(nextHref);
    };
    document.addEventListener("click", handleDocumentClick, true);
    return () => {
      document.removeEventListener("click", handleDocumentClick, true);
    };
  }, [hasUnsavedEdits]);

  const contrastChecks = useMemo(() => checkThemeContrast(config.theme), [config.theme]);
  const allContrastPass = contrastChecks.every((c) => c.passes);
  const subdomainError = useMemo(() => validateSubdomainClient(subdomain), [subdomain]);
  const logoUrlError = useMemo(
    () => validateImageUrlStrict(config.theme.logo_url, false),
    [config.theme.logo_url]
  );
  const bannerUrlError = useMemo(
    () => validateImageUrlStrict(config.theme.banner_url, false),
    [config.theme.banner_url]
  );

  const previewDataset = useMemo(
    () =>
      buildPreviewStorefrontDataset({
        shopId: activeShop?.id || site?.shop_id || "preview-shop",
        shopName: activeShop?.name || site?.shop_name || config.theme.brand_name,
        shopDescription: activeShop?.description || config.theme.tagline,
        products: previewProducts,
        categories: previewCategories,
        vouchers: previewVouchers,
        sellerProducts: products,
        hasFlashSale: previewHasFlashSale,
      }),
    [
      activeShop,
      site,
      config.theme.brand_name,
      config.theme.tagline,
      previewProducts,
      previewCategories,
      previewVouchers,
      products,
      previewHasFlashSale,
    ]
  );

  const platformOrigin = useMemo(() => {
    const scheme = requestProto === "https" ? "https" : "http";
    const host = requestHost || rootDomain || "localhost:3300";
    return `${scheme}://${host}`;
  }, [requestProto, requestHost, rootDomain]);

  const statusMeta = getSiteStatusMeta(site?.status);
  const isSuspended = (site?.status ?? "").toUpperCase() === "SUSPENDED";
  const suspendedReason = site?.suspended_reason?.trim() ?? "";
  const isPublished = (site?.status ?? "").toUpperCase() === "PUBLISHED";
  const cleanSub = normalizeSubdomainInput(subdomain);
  const previewHost = cleanSub ? `${cleanSub}.${rootDomain}` : `<ten-mien>.${rootDomain}`;
  const activeHostDisplay = site?.primary_host || previewHost;

  const activePageMeta = useMemo(
    () => TEMPLATE_PAGE_TABS.find((t) => t.key === sectionPageKey) ?? TEMPLATE_PAGE_TABS[0],
    [sectionPageKey]
  );
  const activePageSections = useMemo(
    () => getPageSections(config, sectionPageKey),
    [config, sectionPageKey]
  );
  const totalSectionsCount = useMemo(() => countAllSections(config), [config]);

  const previewPageSections = useMemo(
    () => getPageSections(config, previewPage),
    [config, previewPage]
  );
  const selectablePreviewSections = useMemo(
    () => previewSelectableSections(previewPage, config.sections, previewPageSections),
    [previewPage, config.sections, previewPageSections]
  );
  const selectablePreviewSectionIds = useMemo(
    () => selectablePreviewSections.map((entry) => entry.id),
    [selectablePreviewSections]
  );
  const sectionAddLimitContext = useMemo(
    () => ({
      pageSectionCount: activePageSections.length,
      pageMaxSections: activePageMeta.maxSections,
      pageLabel: activePageMeta.label,
      totalSectionCount: totalSectionsCount,
      maxTotalSections: MAX_TOTAL_SECTIONS,
    }),
    [
      activePageSections.length,
      activePageMeta.maxSections,
      activePageMeta.label,
      totalSectionsCount,
    ]
  );
  const canAddMoreSectionsOnPage =
    activePageSections.length < activePageMeta.maxSections &&
    totalSectionsCount < MAX_TOTAL_SECTIONS;

  const selectedSection = useMemo(() => {
    if (activePageSections.length === 0) return null;
    if (selectedSectionId) {
      const found = activePageSections.find((s) => s.id === selectedSectionId);
      if (found) return found;
    }
    return activePageSections[0];
  }, [activePageSections, selectedSectionId]);

  const selectedPreviewSectionId = useMemo(() => {
    if (!selectedSection) return null;
    const isMatchedInPreview = selectablePreviewSections.some(
      (entry) => entry.id === selectedSection.id && entry.page === sectionPageKey
    );
    return isMatchedInPreview ? selectedSection.id : null;
  }, [selectedSection, selectablePreviewSections, sectionPageKey]);

  const handleSelectSectionFromPreview = useCallback(
    (sectionId: string) => {
      const target = selectablePreviewSections.find((entry) => entry.id === sectionId);
      if (target) {
        setSectionPageKey(target.page);
      }
      setSelectedSectionId(sectionId);
      setOpenAccordions((prev) => (prev.includes("sections") ? prev : [...prev, "sections"]));
      setScrollEditorNonce((n) => n + 1);
    },
    [selectablePreviewSections]
  );

  const activePublishedVersionNumber = useMemo(() => {
    if (site?.published_version_number) return site.published_version_number;
    if (!site?.published_version_id) return null;
    const found = versions.find((v) => v.id === site.published_version_id);
    return found?.version_number ?? null;
  }, [site, versions]);

  const currentTemplateMeta = useMemo(
    () => templates.find((t) => t.id === config.template_id) ?? null,
    [templates, config.template_id]
  );

  const updateTheme = (patch: Partial<SiteThemeV2>) => {
    const key = `theme:${Object.keys(patch).sort().join(",")}`;
    pushConfig(
      (prev) => ({
        ...prev,
        theme: { ...prev.theme, ...patch },
      }),
      key
    );
    setFormError(null);
  };

  const updateLayout = (patch: Partial<SiteLayoutConfig>) => {
    const key = `layout:${Object.keys(patch).sort().join(",")}`;
    pushConfig(
      (prev) => ({
        ...prev,
        layout: { ...prev.layout, ...patch },
      }),
      key
    );
    setFormError(null);
  };

  const updateSlots = (patch: Partial<SiteLayoutConfig["slots"]>) => {
    pushConfig((prev) => ({
      ...prev,
      layout: {
        ...prev.layout,
        slots: { ...prev.layout.slots, ...patch },
      },
    }));
    setFormError(null);
  };

  const updateCatalogPage = (patch: Partial<CatalogPageConfig>) => {
    const key = `page:catalog:${Object.keys(patch).sort().join(",")}`;
    pushConfig(
      (prev) => ({
        ...prev,
        pages: { ...prev.pages, catalog: { ...prev.pages.catalog, ...patch } },
      }),
      key
    );
    setFormError(null);
  };

  const updatePdpPage = (patch: Partial<PdpPageConfig>) => {
    const key = `page:pdp:${Object.keys(patch).sort().join(",")}`;
    pushConfig(
      (prev) => ({
        ...prev,
        pages: { ...prev.pages, pdp: { ...prev.pages.pdp, ...patch } },
      }),
      key
    );
    setFormError(null);
  };

  const updateCartPage = (patch: Partial<CartPageConfig>) => {
    const key = `page:cart:${Object.keys(patch).sort().join(",")}`;
    pushConfig(
      (prev) => ({
        ...prev,
        pages: { ...prev.pages, cart: { ...prev.pages.cart, ...patch } },
      }),
      key
    );
    setFormError(null);
  };

  const updateInfoPage = (patch: Partial<InfoPageConfig>) => {
    const key = `page:info:${Object.keys(patch).sort().join(",")}`;
    pushConfig(
      (prev) => ({
        ...prev,
        pages: { ...prev.pages, info: { ...prev.pages.info, ...patch } },
      }),
      key
    );
    setFormError(null);
  };

  const updateActivePageSections = (
    updater: (prev: SiteSectionV2[]) => SiteSectionV2[],
    coalesceKey?: string,
    tag?: string
  ) => {
    pushConfig(
      (prev) =>
        setPageSections(prev, sectionPageKey, updater(getPageSections(prev, sectionPageKey))),
      coalesceKey,
      tag
    );
    setFormError(null);
  };

  const handleInsertSectionAt = (type: SiteSectionV2Type, index: number) => {
    if (activePageSections.length >= activePageMeta.maxSections) {
      setFormError(
        `${activePageMeta.label} hỗ trợ tối đa ${activePageMeta.maxSections} khối nội dung.`
      );
      return;
    }
    if (totalSectionsCount >= MAX_TOTAL_SECTIONS) {
      setFormError(`Toàn bộ website hỗ trợ tối đa ${MAX_TOTAL_SECTIONS} khối nội dung.`);
      return;
    }
    const created = createSectionV2Template(type, activePageSections.length);
    const boundedIndex = Math.max(0, Math.min(index, activePageSections.length));
    updateActivePageSections((prev) => insertSectionAt(prev, boundedIndex, created));
    setSelectedSectionId(created.id);
    setOpenAccordions((prev) => (prev.includes("sections") ? prev : [...prev, "sections"]));
    setScrollEditorNonce((n) => n + 1);
    showToast(`Đã thêm khối "${SECTION_V2_TYPE_META[type].label}" vào ${activePageMeta.label}.`);
  };

  const handleMoveSectionTo = (from: number, to: number) => {
    if (from === to || from < 0 || from >= activePageSections.length) return;
    if (to < 0 || to >= activePageSections.length) return;
    updateActivePageSections((prev) => moveSection(prev, from, to));
  };

  const handleMoveSection = (index: number, delta: -1 | 1) => {
    handleMoveSectionTo(index, index + delta);
  };

  const handleToggleSectionVisibility = (id: string) => {
    updateActivePageSections((prev) =>
      prev.map((item) => (item.id === id ? { ...item, visible: !item.visible } : item))
    );
  };

  const handleDeleteSection = (id: string) => {
    const targetSec = activePageSections.find((s) => s.id === id);
    if (!targetSec) return;
    const label = getSectionHeadingPreview(targetSec);
    const tag = `delete:${id}:${Date.now()}`;
    const wasSelected = selectedSectionId === id;
    const nextSelectedId = wasSelected
      ? adjacentSectionIdAfterDelete(activePageSections, id)
      : null;
    updateActivePageSections((prev) => prev.filter((s) => s.id !== id), undefined, tag);
    if (wasSelected) {
      setSelectedSectionId(nextSelectedId);
    }
    if (deleteSectionToastIdRef.current !== null) {
      toast.dismiss(deleteSectionToastIdRef.current);
    }
    deleteSectionToastIdRef.current = toast(`Đã xóa khối ${label}.`, {
      duration: 8_000,
      action: {
        label: "Hoàn tác",
        onClick: () => {
          if (presentTagRef.current !== tag) {
            toast(
              "Không hoàn tác được vì đã có thay đổi khác sau khi xóa khối. Dùng nút Hoàn tác trên thanh công cụ để quay lại từng bước."
            );
            return;
          }
          dispatchHistory({ type: "undoIfTag", tag });
          setSelectedSectionId(id);
          setFormError(null);
        },
      },
    });
  };

  const handleUndoApplyTemplate = async (previousSnapshot: DraftSnapshot) => {
    if (undoingTemplateRef.current) return;
    undoingTemplateRef.current = true;
    setUndoingTemplate(true);
    setFormError(null);
    try {
      const body = buildSaveDraftRequestBody(previousSnapshot);
      const res = await api<{ site: GwSite | null }>("/api/seller/site/draft", {
        method: "PUT",
        body,
      });
      const restoredSub = res.site?.subdomain || body.subdomain;
      const restoredCfg = res.site?.draft_config ?? body.config;
      if (res.site) {
        setSite(res.site);
      }
      resetConfigHistory(restoredCfg);
      setSubdomain(restoredSub);
      setSectionPageKey("home");
      setPreviewPage("home");
      setSelectedSectionId(restoredCfg.sections[0]?.id ?? null);
      setSavedDraft(createDraftSnapshot(restoredSub, restoredCfg));
      toast.success("Đã hoàn tác đổi mẫu và khôi phục bản nháp trước đó.");
      router.refresh();
    } catch (err) {
      const msg =
        err instanceof ApiError ? err.message : "Không thể hoàn tác đổi mẫu. Vui lòng thử lại.";
      setFormError(msg);
      toast.error(msg);
    } finally {
      undoingTemplateRef.current = false;
      setUndoingTemplate(false);
    }
  };

  const handleApplyTemplate = async (template: PlatformTemplateDTO) => {
    const subErr = validateSubdomainClient(cleanSub);
    if (subErr) {
      setFormError(subErr);
      setActiveTab("domains");
      return;
    }
    const previousSnapshot = createDraftSnapshot(subdomain, config);
    setFormError(null);
    setApplyingTemplateId(template.id);
    try {
      const res = await api<{ site: GwSite | null; template_id?: string }>(
        "/api/seller/site/apply-template",
        {
          method: "POST",
          body: {
            template_id: template.id,
            subdomain: cleanSub,
          },
        }
      );
      if (res.site) {
        setSite(res.site);
        const appliedCfg =
          res.site.draft_config ??
          ({
            ...cloneTemplateConfigForShop(template, {
              brandName: config.theme.brand_name || activeShop?.name,
              tagline: config.theme.tagline || activeShop?.description,
              logoUrl: config.theme.logo_url,
            }),
            ...(config.navigation ? { navigation: config.navigation } : {}),
            ...(config.seo ? { seo: config.seo } : {}),
          } as SiteTemplateConfig);
        const appliedSub = res.site.subdomain || cleanSub;
        resetConfigHistory(appliedCfg);
        setSubdomain(appliedSub);
        setSectionPageKey("home");
        setPreviewPage("home");
        setSelectedSectionId(appliedCfg.sections[0]?.id ?? null);
        setSavedDraft(createDraftSnapshot(appliedSub, appliedCfg));
        if (applyUndoToastIdRef.current !== null) {
          toast.dismiss(applyUndoToastIdRef.current);
        }
        applyUndoToastIdRef.current = toast(`Đã áp dụng mẫu "${template.name}" vào bản nháp.`, {
          duration: 20_000,
          action: {
            label: "Hoàn tác đổi mẫu",
            onClick: () => {
              void handleUndoApplyTemplate(previousSnapshot);
            },
          },
        });
        router.refresh();
      }
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : "Không thể áp dụng mẫu giao diện. Vui lòng thử lại.";
      setFormError(msg);
      showToast(msg);
    } finally {
      setApplyingTemplateId(null);
    }
  };

  const refreshVersions = async () => {
    try {
      const res = await api<{ versions: GwSiteVersion[] }>("/api/seller/site/versions");
      setVersions(res.versions ?? []);
    } catch {
      // Non-blocking refresh
    }
  };

  const saveDraftInternal = async (): Promise<GwSite | null> => {
    const body = buildSaveDraftRequestBody({ subdomain, config });
    const clientErr = validateTemplateDraftClient(body.subdomain, body.config);
    if (clientErr) {
      setFormError(clientErr);
      return null;
    }
    setFormError(null);
    setSavingDraft(true);
    try {
      const res = await api<{ site: GwSite | null }>("/api/seller/site/draft", {
        method: "PUT",
        body,
      });
      const persistedSub = res.site?.subdomain || body.subdomain;
      const persistedCfg = res.site?.draft_config ?? body.config;
      if (res.site) {
        setSite(res.site);
        if (res.site.draft_config) {
          replaceConfigPresent(res.site.draft_config);
        }
        setSubdomain(persistedSub);
      }
      setSavedDraft(createDraftSnapshot(persistedSub, persistedCfg));
      return res.site ?? site;
    } catch (err) {
      const msg =
        err instanceof ApiError ? err.message : "Không thể lưu bản nháp website. Vui lòng thử lại.";
      setFormError(msg);
      showToast(msg);
      return null;
    } finally {
      setSavingDraft(false);
    }
  };

  const handleSaveDraftClick = async () => {
    const saved = await saveDraftInternal();
    if (saved) {
      showToast("Đã lưu bản nháp website.");
      router.refresh();
    }
  };

  const handleConfirmDiscard = () => {
    const baseline = savedDraft ?? initialDraft;
    const restoredCfg = buildCleanTemplateConfigPayload(baseline.config);
    resetConfigHistory(restoredCfg);
    setSubdomain(baseline.subdomain);
    setFormError(null);
    const nextSecs = getPageSections(restoredCfg, sectionPageKey);
    if (!nextSecs.some((s) => s.id === selectedSectionId)) {
      setSelectedSectionId(nextSecs[0]?.id ?? null);
    }
    setDiscardOpen(false);
    showToast("Đã bỏ các thay đổi chưa lưu.");
  };

  const handleConfirmLeave = () => {
    const targetHref = pendingNavigationHref;
    setPendingNavigationHref(null);
    if (!targetHref) return;
    router.push(targetHref);
  };

  const handleConfirmPublish = async () => {
    if (isSuspended) return;
    setFormError(null);

    if (dirty || !site) {
      const saved = await saveDraftInternal();
      if (!saved) return;
    }

    setPublishing(true);
    try {
      const res = await api<SitePublishResult>("/api/seller/site/publish", {
        method: "POST",
        body: { note: publishNote.trim() },
      });
      if (res.site) {
        setSite(res.site);
        const publishedSub = res.site.subdomain || cleanSub;
        const publishedCfg = res.site.draft_config ?? config;
        setSavedDraft(createDraftSnapshot(publishedSub, publishedCfg));
      }
      setReview(res.review);
      setPublishNote("");
      setPublishOpen(false);
      if (res.outcome === "PENDING_REVIEW") {
        showToast("Đã gửi duyệt. Website sẽ cập nhật khi được duyệt.");
      } else {
        await refreshVersions();
        const verLabel = res.version?.version_number
          ? `v${res.version.version_number}`
          : "mới nhất";
        showToast(
          `Đã xuất bản phiên bản ${verLabel} lên ${res.site?.primary_host || previewHost}.`
        );
      }
      router.refresh();
    } catch (err) {
      const msg =
        err instanceof ApiError ? err.message : "Không thể xuất bản website. Vui lòng thử lại.";
      setFormError(msg);
      showToast(msg);
    } finally {
      setPublishing(false);
    }
  };

  const handleRollback = async (version: GwSiteVersion) => {
    if (isSuspended) return;
    setFormError(null);
    setRollingBackId(version.id);
    try {
      const res = await api<SitePublishResult>("/api/seller/site/rollback", {
        method: "POST",
        body: {
          version_id: version.id,
          note: rollbackNote.trim() || `Khôi phục về phiên bản v${version.version_number}`,
        },
      });
      setReview(res.review);
      if (res.outcome === "PENDING_REVIEW") {
        setRollbackNote("");
        setRollbackTarget(null);
        showToast(`Đã gửi duyệt yêu cầu khôi phục phiên bản v${version.version_number}.`);
        router.refresh();
        return;
      }
      if (res.site) {
        setSite(res.site);
        const restoredSub = res.site.subdomain || subdomain;
        const restoredCfg = res.site.draft_config ?? config;
        if (res.site.draft_config) {
          resetConfigHistory(res.site.draft_config);
          setSectionPageKey("home");
          setPreviewPage("home");
          setSelectedSectionId(res.site.draft_config.sections[0]?.id ?? null);
        }
        setSubdomain(restoredSub);
        setSavedDraft(createDraftSnapshot(restoredSub, restoredCfg));
      }
      setRollbackNote("");
      setRollbackTarget(null);
      await refreshVersions();
      showToast(`Đã khôi phục website về phiên bản v${version.version_number}.`);
      router.refresh();
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : "Không thể khôi phục phiên bản đã chọn. Vui lòng thử lại.";
      setFormError(msg);
      showToast(msg);
    } finally {
      setRollingBackId(null);
    }
  };

  const handleDomainsChange = (nextDomains: SiteDomainDTO[]) => {
    setDomains(nextDomains);
    const activeCustom = nextDomains.find(
      (d) => d.kind === "CUSTOM" && d.status === "ACTIVE" && d.is_primary
    );
    setSite((prev) => {
      if (!prev) return prev;
      const fallbackHost = prev.subdomain ? `${prev.subdomain}.${rootDomain}` : prev.primary_host;
      const nextPrimary = activeCustom ? activeCustom.host : fallbackHost;
      if (nextPrimary === prev.primary_host) return prev;
      return { ...prev, primary_host: nextPrimary };
    });
    router.refresh();
  };

  if (loadError) {
    return (
      <div className="space-y-4">
        <div className="rounded-xl bg-card px-4 py-3 shadow-card">
          <h1 className="text-xl font-semibold text-foreground">Thiết kế website</h1>
        </div>
        <ErrorState
          title="Không thể tải cấu hình website"
          description={loadError}
          onRetry={() => router.refresh()}
        />
      </div>
    );
  }

  const activePresetId = THEME_PRESETS.find(
    (p) => p.colors.accent_color.toUpperCase() === config.theme.accent_color.toUpperCase()
  )?.id;

  const accentContrastCheck = contrastChecks.find((c) => c.id === "accent-text") ?? null;
  const accentRawVal = String(config.theme.accent_color ?? "");
  const accentValidHex = isValidHexColor(accentRawVal);
  const isDarkThemeMode = isDarkHex(config.theme.bg_color);

  const handleAccentColorChange = (rawHex: string) => {
    const upper = rawHex.toUpperCase();
    if (isValidHexColor(upper)) {
      updateTheme({
        accent_color: upper,
        accent_text_color: pickContrastingAccentText(upper),
      });
    } else {
      updateTheme({ accent_color: upper });
    }
  };

  const brandUnsafe = checkUnsafeText(config.theme.brand_name);
  const taglineUnsafe = checkUnsafeText(config.theme.tagline ?? "");
  const announceUnsafe = checkUnsafeText(config.layout.announcement_text ?? "");

  const currentFontKey: SiteFontFamily = Object.prototype.hasOwnProperty.call(
    SITE_UI_FONT_STACKS,
    config.theme.font_family
  )
    ? config.theme.font_family
    : "work-sans";

  const publicSiteHref =
    isPublished && site?.primary_host
      ? buildPublicSiteUrl(site.primary_host, requestHost, requestProto)
      : "";

  const rollbackTargetTemplateLabel = rollbackTarget
    ? templates.find((t) => t.id === (rollbackTarget.config?.template_id || "legacy-v1"))?.name ||
      rollbackTarget.config?.template_id ||
      "Mẫu cũ"
    : "";

  return (
    <div className="space-y-4">
      {/* Studio Top Bar (A7) */}
      <header className="flex flex-col gap-3 rounded-xl bg-card px-4 py-3 shadow-card md:flex-row md:items-center md:justify-between">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold text-foreground">Thiết kế website</h1>
            <StatusBadge tone={siteStatusTone(site?.status)}>
              {statusMeta.label}
              {activePublishedVersionNumber ? ` v${activePublishedVersionNumber}` : ""}
            </StatusBadge>
            {review?.status === "PENDING" ? (
              <StatusBadge tone="attention">Chờ duyệt</StatusBadge>
            ) : null}
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <span
                aria-hidden="true"
                className={cn(
                  "size-2 shrink-0 rounded-full",
                  dirty ? "bg-badge-warning-ink" : "bg-badge-success-ink"
                )}
              />
              <span>{dirty ? "Bản nháp chưa lưu" : "Đã đồng bộ"}</span>
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-muted-foreground">
            <span className="font-medium break-words [overflow-wrap:anywhere] text-foreground">
              {activeHostDisplay}
            </span>
            {publicSiteHref ? (
              <a
                href={publicSiteHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-medium text-brand hover:underline"
              >
                <span>Xem website</span>
                <ExternalLink className="size-3.5" aria-hidden="true" />
              </a>
            ) : null}
            <span aria-hidden="true">·</span>
            <span>Mẫu: {currentTemplateMeta?.name || config.template_id}</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">
              {totalSectionsCount}/{MAX_TOTAL_SECTIONS} khối
            </span>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <TooltipProvider delayDuration={200}>
            <div className="inline-flex items-center gap-1">
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="inline-flex">
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      aria-label="Hoàn tác (⌘Z / Ctrl+Z)"
                      disabled={
                        !canUndo ||
                        savingDraft ||
                        publishing ||
                        Boolean(applyingTemplateId) ||
                        undoingTemplate
                      }
                      onClick={handleUndo}
                      className="size-10 rounded-full md:size-8"
                    >
                      <Undo2 className="size-4" aria-hidden="true" />
                    </Button>
                  </span>
                </TooltipTrigger>
                <TooltipContent>Hoàn tác (⌘Z / Ctrl+Z)</TooltipContent>
              </Tooltip>

              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="inline-flex">
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      aria-label="Làm lại (⌘⇧Z / Ctrl+Y)"
                      disabled={
                        !canRedo ||
                        savingDraft ||
                        publishing ||
                        Boolean(applyingTemplateId) ||
                        undoingTemplate
                      }
                      onClick={handleRedo}
                      className="size-10 rounded-full md:size-8"
                    >
                      <Redo2 className="size-4" aria-hidden="true" />
                    </Button>
                  </span>
                </TooltipTrigger>
                <TooltipContent>Làm lại (⌘⇧Z / Ctrl+Y)</TooltipContent>
              </Tooltip>
            </div>
          </TooltipProvider>

          {site ? (
            <Button variant="ghost" size="sm" asChild className="min-h-10 md:min-h-8">
              <Link href="/seller/site/preview">Xem trước</Link>
            </Button>
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled
              className="min-h-10 md:min-h-8"
            >
              Xem trước
            </Button>
          )}

          {hasUnsavedEdits ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={savingDraft || publishing || Boolean(applyingTemplateId) || undoingTemplate}
              onClick={() => setDiscardOpen(true)}
              className="min-h-10 md:min-h-8"
            >
              Bỏ thay đổi
            </Button>
          ) : null}

          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={savingDraft || publishing || Boolean(applyingTemplateId) || undoingTemplate}
            onClick={() => void handleSaveDraftClick()}
            className="min-h-10 md:min-h-8"
          >
            {savingDraft ? "Đang lưu..." : "Lưu nháp"}
          </Button>

          <Button
            type="button"
            size="sm"
            disabled={
              isSuspended ||
              savingDraft ||
              publishing ||
              Boolean(applyingTemplateId) ||
              undoingTemplate
            }
            onClick={() => setPublishOpen(true)}
            className="min-h-10 md:min-h-8"
          >
            {publishing ? "Đang xuất bản..." : "Xuất bản"}
          </Button>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="Thêm thao tác"
                className="size-10 rounded-full md:size-8"
              >
                <MoreHorizontal className="size-4" aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              <DropdownMenuItem
                onSelect={() => setActiveTab("code")}
                className="flex items-start gap-2.5 py-2"
              >
                <Code2 className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <div className="min-w-0">
                  <div className="text-sm font-medium text-foreground">Chỉnh sửa mã (nâng cao)</div>
                  <div className="text-xs text-muted-foreground">Dành cho người rành kỹ thuật</div>
                </div>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      {isSuspended && (
        <Alert variant="destructive">
          <AlertTriangle className="size-4" aria-hidden="true" />
          <AlertTitle>Quản trị viên NexusMart đã tạm khóa website cửa hàng</AlertTitle>
          <AlertDescription>
            {suspendedReason
              ? `Lý do: ${suspendedReason}${endsWithSentencePunctuation(suspendedReason) ? "" : "."} `
              : ""}
            Cửa hàng vẫn có thể chỉnh sửa và lưu bản nháp, nhưng cần quản trị viên mở khóa trước khi
            xuất bản lại.
          </AlertDescription>
        </Alert>
      )}

      <SiteReviewNotice
        review={review}
        liveText={
          isPublished && activePublishedVersionNumber
            ? `Khách vẫn thấy phiên bản v${activePublishedVersionNumber}.`
            : "Website chưa hiển thị cho khách."
        }
        onWithdrawn={() => {
          setReview(null);
          showToast("Đã rút yêu cầu duyệt.");
          router.refresh();
        }}
        onError={showToast}
      />

      {formError && (
        <Alert variant="destructive">
          <AlertCircle className="size-4" aria-hidden="true" />
          <AlertDescription>{formError}</AlertDescription>
        </Alert>
      )}

      {/* 5-Mode Studio Tabs (A7) */}
      <Tabs
        value={activeTab}
        onValueChange={(next) => setActiveTab(next as EditorTab)}
        className="gap-4"
      >
        <TabsList
          aria-label="Các chế độ thiết kế website"
          className="flex w-full flex-wrap justify-start gap-1 rounded-xl bg-card p-1.5 shadow-card group-data-[orientation=horizontal]/tabs:h-auto"
        >
          <TabsTrigger value="templates" className="min-h-10 shrink-0 md:min-h-8">
            <span>Mẫu</span>
            <span className="text-xs text-muted-foreground tabular-nums">{templates.length}</span>
          </TabsTrigger>
          <TabsTrigger value="customize" className="min-h-10 shrink-0 md:min-h-8">
            <span>Tùy chỉnh</span>
            <span className="text-xs text-muted-foreground tabular-nums">{totalSectionsCount}</span>
          </TabsTrigger>
          <TabsTrigger value="navigation" className="min-h-10 shrink-0 md:min-h-8">
            <span>Điều hướng</span>
          </TabsTrigger>
          <TabsTrigger value="seo" className="min-h-10 shrink-0 md:min-h-8">
            <span>Tối ưu tìm kiếm</span>
          </TabsTrigger>
          <TabsTrigger value="domains" className="min-h-10 shrink-0 md:min-h-8">
            Tên miền
          </TabsTrigger>
          <TabsTrigger value="versions" className="min-h-10 shrink-0 md:min-h-8">
            <span>Phiên bản</span>
            <span className="text-xs text-muted-foreground tabular-nums">{versions.length}</span>
          </TabsTrigger>
        </TabsList>

        {/* MODE 1: Mẫu (A8 3-column gallery + large Dialog preview) */}
        <TabsContent value="templates">
          <TemplateGalleryTab
            templates={templates}
            currentTemplateId={config.template_id}
            currentConfig={config}
            previewDataset={previewDataset}
            platformOrigin={platformOrigin}
            applyingTemplateId={applyingTemplateId}
            onApplyTemplate={handleApplyTemplate}
          />
        </TabsContent>

        {/* MODE 2: Tuỳ chỉnh — Left 360px Accordion Inspector + Right Live Preview */}
        <TabsContent value="customize">
          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[360px_minmax(0,1fr)]">
            <Card className="py-2">
              <CardContent className="px-4">
                <Accordion type="multiple" value={openAccordions} onValueChange={setOpenAccordions}>
                  {/* Group 1: Accent Color & Contrast */}
                  <AccordionItem value="colors">
                    <AccordionTrigger className="items-center py-3.5 hover:no-underline">
                      <span className="flex items-center gap-2 font-semibold text-foreground">
                        <span>Màu nhấn &amp; tương phản</span>
                        <StatusBadge tone={allContrastPass ? "success" : "critical"}>
                          {allContrastPass ? "Đạt chuẩn" : "Cần sửa"}
                        </StatusBadge>
                      </span>
                    </AccordionTrigger>
                    <AccordionContent className="space-y-3.5">
                      <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-muted/40 px-2.5 py-2 text-xs text-muted-foreground">
                        <span>Chế độ giao diện mẫu</span>
                        <Badge variant="neutral">{isDarkThemeMode ? "Nền tối" : "Nền sáng"}</Badge>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        {THEME_PRESETS.map((preset) => {
                          const active = activePresetId === preset.id;
                          return (
                            <button
                              key={preset.id}
                              type="button"
                              onClick={() => handleAccentColorChange(preset.colors.accent_color)}
                              className={cn(
                                "flex flex-col gap-1.5 rounded-md border px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                active
                                  ? "border-brand bg-badge-info-bg/45"
                                  : "border-border bg-muted/35 hover:border-input hover:bg-muted/70"
                              )}
                            >
                              <div className="flex items-center justify-between gap-1.5">
                                <span className="truncate text-xs font-semibold text-foreground">
                                  {preset.name}
                                </span>
                                <span
                                  className="size-3 shrink-0 rounded-full border border-input"
                                  style={{ backgroundColor: preset.colors.accent_color }}
                                  aria-hidden="true"
                                />
                              </div>
                            </button>
                          );
                        })}
                      </div>

                      <Field className="gap-1">
                        <FieldLabel htmlFor="color-accent_color" className="text-xs font-medium">
                          Màu nhấn
                        </FieldLabel>
                        <div className="flex items-center gap-1.5">
                          <input
                            type="color"
                            aria-label="Chọn Màu nhấn"
                            value={accentValidHex ? accentRawVal : DEFAULT_ACCENT_COLOR}
                            onChange={(e) => handleAccentColorChange(e.target.value)}
                            className="size-8 shrink-0 cursor-pointer rounded-md border border-input bg-card p-0.5"
                          />
                          <Input
                            id="color-accent_color"
                            type="text"
                            value={accentRawVal}
                            maxLength={7}
                            onChange={(e) => handleAccentColorChange(e.target.value)}
                            placeholder={DEFAULT_ACCENT_COLOR}
                            className="h-8 bg-card px-2 font-mono text-xs tabular-nums"
                          />
                        </div>
                        <FieldDescription className="text-xs">
                          Màu nền, chữ và bo góc được đồng bộ tự động theo chuẩn giao diện mẫu.
                        </FieldDescription>
                      </Field>

                      {accentContrastCheck ? (
                        <div
                          className={cn(
                            "space-y-2 rounded-xl border p-3",
                            allContrastPass
                              ? "border-border bg-muted/35"
                              : "border-destructive/40 bg-badge-critical-bg/45"
                          )}
                          aria-live="polite"
                        >
                          <div className="flex items-center justify-between gap-2 text-xs font-semibold text-foreground">
                            <span>Tương phản màu nhấn (≥ 4,5:1)</span>
                          </div>
                          {!allContrastPass && (
                            <p
                              role="alert"
                              className="text-xs leading-snug font-medium text-badge-critical-ink"
                            >
                              Cảnh báo tương phản thấp: vui lòng điều chỉnh màu nhấn đạt tối thiểu
                              4,5:1 để đảm bảo dễ đọc trước khi lưu nháp.
                            </p>
                          )}
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="min-w-0 truncate text-muted-foreground">
                              {accentContrastCheck.label}
                            </span>
                            <span className="flex shrink-0 items-center gap-1.5">
                              <span className="font-semibold text-foreground tabular-nums">
                                {formatContrastRatio(accentContrastCheck.ratio)}
                              </span>
                              <StatusBadge
                                tone={accentContrastCheck.passes ? "success" : "critical"}
                              >
                                {accentContrastCheck.passes ? "Đạt" : "Thấp"}
                              </StatusBadge>
                            </span>
                          </div>
                        </div>
                      ) : null}
                    </AccordionContent>
                  </AccordionItem>

                  {/* Group 2: Brand, Font (§17.2), Logo / Banner */}
                  <AccordionItem value="brand-font">
                    <AccordionTrigger className="py-3.5 font-semibold text-foreground hover:no-underline">
                      Phông chữ, thương hiệu &amp; ảnh
                    </AccordionTrigger>
                    <AccordionContent className="space-y-3">
                      <Field className="gap-1.5">
                        <FieldLabel htmlFor="site-font-family" className="text-xs font-medium">
                          Phông chữ website
                        </FieldLabel>
                        <Select
                          value={currentFontKey}
                          onValueChange={(v) => updateTheme({ font_family: v as SiteFontFamily })}
                        >
                          <SelectTrigger id="site-font-family" size="sm" className="w-full bg-card">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {SITE_FONT_OPTIONS.map((fontOpt) => (
                              <SelectItem
                                key={fontOpt.value}
                                value={fontOpt.value}
                                style={{ fontFamily: fontOpt.stack }}
                              >
                                {fontOpt.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <div
                          className="rounded-md border border-border bg-muted/40 px-2.5 py-1.5 text-xs text-foreground"
                          style={{ fontFamily: SITE_UI_FONT_STACKS[currentFontKey] }}
                        >
                          Mẫu chữ: {SITE_FONT_LABELS[currentFontKey]} · Tiếng Việt · 249.000₫
                        </div>
                      </Field>

                      <Field className="gap-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <FieldLabel htmlFor="site-brand" className="text-xs font-medium">
                            Tên thương hiệu
                          </FieldLabel>
                          <span className="text-xs text-muted-foreground tabular-nums">
                            {config.theme.brand_name.length}/80
                          </span>
                        </div>
                        <Input
                          id="site-brand"
                          type="text"
                          value={config.theme.brand_name}
                          maxLength={80}
                          onChange={(e) => updateTheme({ brand_name: e.target.value })}
                          className="h-8 bg-card text-sm"
                        />
                        {brandUnsafe ? (
                          <FieldError className="text-xs">Bị chặn vì {brandUnsafe}.</FieldError>
                        ) : null}
                      </Field>

                      <Field className="gap-1">
                        <FieldLabel htmlFor="site-density" className="text-xs font-medium">
                          Mật độ
                        </FieldLabel>
                        <Select
                          value={config.theme.density || DEFAULT_SELECT_VALUE}
                          onValueChange={(v) =>
                            updateTheme({
                              density: (v === DEFAULT_SELECT_VALUE ? "" : v) as SiteDensity,
                            })
                          }
                        >
                          <SelectTrigger id="site-density" size="sm" className="w-full bg-card">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {DENSITY_OPTIONS.map((d) => (
                              <SelectItem
                                key={d.value || "default"}
                                value={d.value || DEFAULT_SELECT_VALUE}
                              >
                                {d.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </Field>

                      <Field className="gap-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <FieldLabel htmlFor="site-tagline" className="text-xs font-medium">
                            Khẩu hiệu ngắn
                          </FieldLabel>
                          <span className="text-xs text-muted-foreground tabular-nums">
                            {(config.theme.tagline ?? "").length}/160
                          </span>
                        </div>
                        <Input
                          id="site-tagline"
                          type="text"
                          value={config.theme.tagline ?? ""}
                          maxLength={160}
                          onChange={(e) => updateTheme({ tagline: e.target.value })}
                          placeholder="Hàng chính hãng, giao toàn quốc"
                          className="h-8 bg-card text-sm"
                        />
                        {taglineUnsafe ? (
                          <FieldError className="text-xs">Bị chặn vì {taglineUnsafe}.</FieldError>
                        ) : null}
                      </Field>

                      <Field className="gap-1.5">
                        <FieldLabel htmlFor="site-logo-url" className="text-xs font-medium">
                          Ảnh logo
                        </FieldLabel>
                        <div className="flex items-center gap-2">
                          {config.theme.logo_url && !logoUrlError ? (
                            <img
                              src={config.theme.logo_url}
                              alt="Xem trước logo cửa hàng"
                              width={32}
                              height={32}
                              className="size-8 shrink-0 rounded-md border border-border bg-muted object-cover"
                            />
                          ) : null}
                          <Input
                            id="site-logo-url"
                            type="text"
                            value={config.theme.logo_url ?? ""}
                            maxLength={500}
                            onChange={(e) => updateTheme({ logo_url: e.target.value })}
                            placeholder="/banners/vietnam-workshop.jpg"
                            aria-invalid={Boolean(logoUrlError)}
                            className="h-8 bg-card text-sm"
                          />
                        </div>
                        <SingleMediaUploadButton
                          label="Tải ảnh lên"
                          onUploaded={(url) => updateTheme({ logo_url: url })}
                        />
                        {logoUrlError ? (
                          <FieldError className="text-xs">{logoUrlError}</FieldError>
                        ) : (
                          <div className="flex flex-wrap gap-1.5 pt-0.5">
                            {QUICK_MEDIA_ASSETS.slice(0, 3).map((asset) => {
                              const active = config.theme.logo_url === asset.url;
                              return (
                                <button
                                  key={`logo-${asset.url}`}
                                  type="button"
                                  onClick={() => updateTheme({ logo_url: asset.url })}
                                  className={cn(
                                    "inline-flex min-h-7 items-center rounded-sm border px-2 py-0.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                    active
                                      ? "border-brand/40 bg-badge-info-bg text-badge-info-ink"
                                      : "border-border bg-muted/60 text-muted-foreground hover:bg-secondary hover:text-foreground"
                                  )}
                                >
                                  {asset.label}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </Field>

                      <Field className="gap-1.5">
                        <FieldLabel htmlFor="site-banner-url" className="text-xs font-medium">
                          Ảnh dự phòng cho các khối
                        </FieldLabel>
                        <FieldDescription className="text-xs">
                          Dùng khi khối bộ sưu tập hoặc khối banner chưa có ảnh riêng, và cho trang
                          Giới thiệu. Ảnh đầu trang chủ đổi trong khối Banner đầu trang ở mục Khối.
                        </FieldDescription>
                        <div className="flex items-center gap-2">
                          {config.theme.banner_url && !bannerUrlError ? (
                            <img
                              src={config.theme.banner_url}
                              alt="Xem trước ảnh bìa cửa hàng"
                              width={48}
                              height={32}
                              className="h-8 w-12 shrink-0 rounded-md border border-border bg-muted object-cover"
                            />
                          ) : null}
                          <Input
                            id="site-banner-url"
                            type="text"
                            value={config.theme.banner_url ?? ""}
                            maxLength={500}
                            onChange={(e) => updateTheme({ banner_url: e.target.value })}
                            placeholder="/banners/campaign-everyday.jpg"
                            aria-invalid={Boolean(bannerUrlError)}
                            className="h-8 bg-card text-sm"
                          />
                        </div>
                        <SingleMediaUploadButton
                          label="Tải ảnh lên"
                          onUploaded={(url) => updateTheme({ banner_url: url })}
                        />
                        {bannerUrlError ? (
                          <FieldError className="text-xs">{bannerUrlError}</FieldError>
                        ) : (
                          <div className="flex flex-wrap gap-1.5 pt-0.5">
                            {QUICK_MEDIA_ASSETS.map((asset) => {
                              const active = config.theme.banner_url === asset.url;
                              return (
                                <button
                                  key={`banner-${asset.url}`}
                                  type="button"
                                  onClick={() => updateTheme({ banner_url: asset.url })}
                                  className={cn(
                                    "inline-flex min-h-7 items-center rounded-sm border px-2 py-0.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                    active
                                      ? "border-brand/40 bg-badge-info-bg text-badge-info-ink"
                                      : "border-border bg-muted/60 text-muted-foreground hover:bg-secondary hover:text-foreground"
                                  )}
                                >
                                  {asset.label}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </Field>
                    </AccordionContent>
                  </AccordionItem>

                  {/* Group 3: Global Chrome, Announcement & Storefront Slots */}
                  <AccordionItem value="chrome-slots">
                    <AccordionTrigger className="py-3.5 font-semibold text-foreground hover:no-underline">
                      Khung, thông báo &amp; tiện ích
                    </AccordionTrigger>
                    <AccordionContent className="space-y-3">
                      <div className="space-y-2.5">
                        <Field className="gap-1">
                          <FieldLabel htmlFor="layout-archetype" className="text-xs font-medium">
                            Phong cách
                          </FieldLabel>
                          <Select
                            value={config.layout.archetype}
                            onValueChange={(v) => updateLayout({ archetype: v as SiteArchetype })}
                          >
                            <SelectTrigger
                              id="layout-archetype"
                              size="sm"
                              className="w-full min-w-0 bg-card"
                            >
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {ARCHETYPE_OPTIONS.map((opt) => (
                                <SelectItem key={opt.value} value={opt.value}>
                                  {opt.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </Field>

                        <Field className="gap-1">
                          <FieldLabel htmlFor="layout-header" className="text-xs font-medium">
                            Đầu trang
                          </FieldLabel>
                          <Select
                            value={config.layout.header_style}
                            onValueChange={(v) =>
                              updateLayout({ header_style: v as SiteHeaderStyle })
                            }
                          >
                            <SelectTrigger
                              id="layout-header"
                              size="sm"
                              className="w-full min-w-0 bg-card"
                            >
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {HEADER_STYLE_OPTIONS.map((opt) => (
                                <SelectItem key={opt.value} value={opt.value}>
                                  {opt.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </Field>

                        <Field className="gap-1">
                          <FieldLabel htmlFor="layout-footer" className="text-xs font-medium">
                            Chân trang
                          </FieldLabel>
                          <Select
                            value={config.layout.footer_style}
                            onValueChange={(v) =>
                              updateLayout({ footer_style: v as SiteFooterStyle })
                            }
                          >
                            <SelectTrigger
                              id="layout-footer"
                              size="sm"
                              className="w-full min-w-0 bg-card"
                            >
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {FOOTER_STYLE_OPTIONS.map((opt) => (
                                <SelectItem key={opt.value} value={opt.value}>
                                  {opt.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </Field>

                        <Field className="gap-1">
                          <FieldLabel htmlFor="layout-width" className="text-xs font-medium">
                            Độ rộng khung
                          </FieldLabel>
                          <Select
                            value={config.layout.container_width}
                            onValueChange={(v) =>
                              updateLayout({ container_width: v as SiteContainerWidth })
                            }
                          >
                            <SelectTrigger
                              id="layout-width"
                              size="sm"
                              className="w-full min-w-0 bg-card"
                            >
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {CONTAINER_WIDTH_OPTIONS.map((opt) => (
                                <SelectItem key={opt.value} value={opt.value}>
                                  {opt.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </Field>
                      </div>

                      <Field className="gap-1">
                        <FieldLabel htmlFor="layout-card" className="text-xs font-medium">
                          Kiểu thẻ sản phẩm
                        </FieldLabel>
                        <Select
                          value={config.layout.card_style}
                          onValueChange={(v) => updateLayout({ card_style: v as SiteCardStyle })}
                        >
                          <SelectTrigger id="layout-card" size="sm" className="w-full bg-card">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {CARD_STYLE_OPTIONS.map((opt) => (
                              <SelectItem key={opt.value} value={opt.value}>
                                {opt.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </Field>

                      <div className="space-y-2.5 rounded-lg border border-border bg-muted/35 p-3">
                        <label className="flex cursor-pointer items-center justify-between gap-2 text-xs font-medium text-foreground">
                          <span>Hiển thị thanh thông báo đầu trang</span>
                          <Switch
                            size="sm"
                            checked={config.layout.show_announcement}
                            onCheckedChange={(checked) =>
                              updateLayout({ show_announcement: checked })
                            }
                          />
                        </label>

                        {config.layout.show_announcement && (
                          <Field className="gap-1">
                            <div className="flex items-center justify-between gap-2">
                              <FieldLabel
                                htmlFor="layout-announce-text"
                                className="text-xs font-medium"
                              >
                                Nội dung thông báo
                              </FieldLabel>
                              <span className="text-xs text-muted-foreground tabular-nums">
                                {(config.layout.announcement_text ?? "").length}/140
                              </span>
                            </div>
                            <Input
                              id="layout-announce-text"
                              type="text"
                              value={config.layout.announcement_text ?? ""}
                              maxLength={140}
                              onChange={(e) => updateLayout({ announcement_text: e.target.value })}
                              placeholder="Giao toàn quốc trong 1–3 ngày"
                              className="h-8 bg-card text-sm"
                            />
                            {announceUnsafe ? (
                              <FieldError className="text-xs">
                                Bị chặn vì {announceUnsafe}.
                              </FieldError>
                            ) : null}
                          </Field>
                        )}
                      </div>

                      <div className="space-y-2">
                        <label className="flex cursor-pointer items-start justify-between gap-3 rounded-lg border border-border bg-muted/35 p-3">
                          <span className="min-w-0">
                            <strong className="block text-xs font-semibold text-foreground">
                              Tìm kiếm nhanh
                            </strong>
                            <small className="text-xs text-muted-foreground">
                              Thanh tìm sản phẩm trên đầu trang
                            </small>
                          </span>
                          <Switch
                            size="sm"
                            checked={config.layout.slots.search}
                            onCheckedChange={(checked) => updateSlots({ search: checked })}
                          />
                        </label>

                        <label className="flex cursor-pointer items-start justify-between gap-3 rounded-lg border border-border bg-muted/35 p-3">
                          <span className="min-w-0">
                            <strong className="block text-xs font-semibold text-foreground">
                              Khung tin nhắn cửa hàng
                            </strong>
                            <small className="text-xs text-muted-foreground">
                              Khách hàng nhắn trực tiếp với cửa hàng
                            </small>
                          </span>
                          <Switch
                            size="sm"
                            checked={config.layout.slots.chat}
                            onCheckedChange={(checked) => updateSlots({ chat: checked })}
                          />
                        </label>

                        <label className="flex cursor-pointer items-start justify-between gap-3 rounded-lg border border-border bg-muted/35 p-3">
                          <span className="min-w-0">
                            <strong className="block text-xs font-semibold text-foreground">
                              Trợ lý AI tư vấn
                            </strong>
                            <small className="text-xs text-muted-foreground">
                              Hỗ trợ tư vấn sản phẩm và chính sách
                            </small>
                          </span>
                          <Switch
                            size="sm"
                            checked={config.layout.slots.assistant}
                            onCheckedChange={(checked) => updateSlots({ assistant: checked })}
                          />
                        </label>
                      </div>
                    </AccordionContent>
                  </AccordionItem>

                  {/* Group 4: 4 Sub-Page Layouts */}
                  <AccordionItem value="subpages">
                    <AccordionTrigger className="py-3.5 font-semibold text-foreground hover:no-underline">
                      Bố cục 4 trang phụ
                    </AccordionTrigger>
                    <AccordionContent className="space-y-3">
                      {/* Catalog */}
                      <div className="space-y-2.5 rounded-lg border border-border bg-muted/35 p-3">
                        <h3 className="text-xs font-semibold text-foreground">
                          Danh sách (/products)
                        </h3>
                        <div className="space-y-2.5">
                          <Field className="gap-1">
                            <FieldLabel htmlFor="pg-cat-layout" className="text-xs font-medium">
                              Bố cục
                            </FieldLabel>
                            <Select
                              value={config.pages.catalog.layout}
                              onValueChange={(v) =>
                                updateCatalogPage({ layout: v as SiteCatalogLayout })
                              }
                            >
                              <SelectTrigger
                                id="pg-cat-layout"
                                size="sm"
                                className="w-full min-w-0 bg-card"
                              >
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {CATALOG_LAYOUT_OPTIONS.map((opt) => (
                                  <SelectItem key={opt.value} value={opt.value}>
                                    {opt.label}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </Field>
                          <Field className="gap-1">
                            <FieldLabel htmlFor="pg-cat-cols" className="text-xs font-medium">
                              Số cột (1–5)
                            </FieldLabel>
                            <Input
                              id="pg-cat-cols"
                              type="number"
                              min={1}
                              max={5}
                              value={config.pages.catalog.columns}
                              onChange={(e) =>
                                updateCatalogPage({
                                  columns: Math.max(
                                    1,
                                    Math.min(5, Math.trunc(Number(e.target.value) || 3))
                                  ),
                                })
                              }
                              className="h-8 bg-card text-sm tabular-nums"
                            />
                          </Field>
                        </div>

                        <Field className="gap-1">
                          <FieldLabel htmlFor="pg-cat-title" className="text-xs font-medium">
                            Tiêu đề đầu trang
                          </FieldLabel>
                          <Input
                            id="pg-cat-title"
                            type="text"
                            maxLength={120}
                            value={config.pages.catalog.intro_title}
                            onChange={(e) => updateCatalogPage({ intro_title: e.target.value })}
                            className="h-8 bg-card text-sm"
                          />
                        </Field>

                        <Field className="gap-1">
                          <FieldLabel htmlFor="pg-cat-sub" className="text-xs font-medium">
                            Mô tả ngắn
                          </FieldLabel>
                          <Input
                            id="pg-cat-sub"
                            type="text"
                            maxLength={300}
                            value={config.pages.catalog.intro_subtitle}
                            onChange={(e) => updateCatalogPage({ intro_subtitle: e.target.value })}
                            className="h-8 bg-card text-sm"
                          />
                        </Field>

                        <div className="space-y-2 pt-0.5">
                          <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
                            <Checkbox
                              checked={config.pages.catalog.show_filters}
                              onCheckedChange={(checked) =>
                                updateCatalogPage({ show_filters: checked === true })
                              }
                            />
                            <span>Hiện bộ lọc danh mục</span>
                          </label>
                          <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
                            <Checkbox
                              checked={config.pages.catalog.show_search}
                              onCheckedChange={(checked) =>
                                updateCatalogPage({ show_search: checked === true })
                              }
                            />
                            <span>Hiện ô tìm kiếm</span>
                          </label>
                          <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
                            <Checkbox
                              checked={config.pages.catalog.show_sku_matrix}
                              onCheckedChange={(checked) =>
                                updateCatalogPage({ show_sku_matrix: checked === true })
                              }
                            />
                            <span>Chế độ bảng ma trận SKU</span>
                          </label>
                        </div>
                      </div>

                      {/* PDP */}
                      <div className="space-y-2.5 rounded-lg border border-border bg-muted/35 p-3">
                        <h3 className="text-xs font-semibold text-foreground">Chi tiết sản phẩm</h3>
                        <div className="space-y-2.5">
                          <Field className="gap-1">
                            <FieldLabel htmlFor="pg-pdp-layout" className="text-xs font-medium">
                              Bố cục trang chi tiết
                            </FieldLabel>
                            <Select
                              value={config.pages.pdp.layout}
                              onValueChange={(v) => updatePdpPage({ layout: v as SitePdpLayout })}
                            >
                              <SelectTrigger
                                id="pg-pdp-layout"
                                size="sm"
                                className="w-full min-w-0 bg-card"
                              >
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {PDP_LAYOUT_OPTIONS.map((opt) => (
                                  <SelectItem key={opt.value} value={opt.value}>
                                    {opt.label}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </Field>
                          <Field className="gap-1">
                            <FieldLabel htmlFor="pg-pdp-gal" className="text-xs font-medium">
                              Bộ ảnh sản phẩm
                            </FieldLabel>
                            <Select
                              value={config.pages.pdp.gallery_style}
                              onValueChange={(v) =>
                                updatePdpPage({ gallery_style: v as SitePdpGalleryStyle })
                              }
                            >
                              <SelectTrigger
                                id="pg-pdp-gal"
                                size="sm"
                                className="w-full min-w-0 bg-card"
                              >
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {PDP_GALLERY_OPTIONS.map((opt) => (
                                  <SelectItem key={opt.value} value={opt.value}>
                                    {opt.label}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </Field>
                        </div>

                        <div className="space-y-2 pt-0.5">
                          <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
                            <Checkbox
                              checked={config.pages.pdp.show_vouchers}
                              onCheckedChange={(checked) =>
                                updatePdpPage({ show_vouchers: checked === true })
                              }
                            />
                            <span>Hiện mã giảm giá</span>
                          </label>
                          <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
                            <Checkbox
                              checked={config.pages.pdp.show_sku_table}
                              onCheckedChange={(checked) =>
                                updatePdpPage({ show_sku_table: checked === true })
                              }
                            />
                            <span>Hiện bảng tồn kho SKU</span>
                          </label>
                          <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
                            <Checkbox
                              checked={config.pages.pdp.show_story_band}
                              onCheckedChange={(checked) =>
                                updatePdpPage({ show_story_band: checked === true })
                              }
                            />
                            <span>Hiện dải thông tin sản phẩm</span>
                          </label>
                          <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
                            <Checkbox
                              checked={config.pages.pdp.show_related}
                              onCheckedChange={(checked) =>
                                updatePdpPage({ show_related: checked === true })
                              }
                            />
                            <span>Hiện sản phẩm liên quan</span>
                          </label>
                        </div>
                      </div>

                      {/* Cart */}
                      <div className="space-y-2.5 rounded-lg border border-border bg-muted/35 p-3">
                        <h3 className="text-xs font-semibold text-foreground">Giỏ hàng (/cart)</h3>
                        <Field className="gap-1">
                          <FieldLabel htmlFor="pg-cart-layout" className="text-xs font-medium">
                            Bố cục giỏ hàng
                          </FieldLabel>
                          <Select
                            value={config.pages.cart.layout}
                            onValueChange={(v) => updateCartPage({ layout: v as SiteCartLayout })}
                          >
                            <SelectTrigger id="pg-cart-layout" size="sm" className="w-full bg-card">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {CART_LAYOUT_OPTIONS.map((opt) => (
                                <SelectItem key={opt.value} value={opt.value}>
                                  {opt.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </Field>
                        <Field className="gap-1">
                          <FieldLabel htmlFor="pg-cart-trust" className="text-xs font-medium">
                            Cam kết dưới nút thanh toán
                          </FieldLabel>
                          <Textarea
                            id="pg-cart-trust"
                            rows={2}
                            maxLength={240}
                            value={config.pages.cart.trust_note}
                            onChange={(e) => updateCartPage({ trust_note: e.target.value })}
                            className="bg-card text-sm"
                          />
                        </Field>
                        <div className="space-y-2 pt-0.5">
                          <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
                            <Checkbox
                              checked={config.pages.cart.show_vouchers}
                              onCheckedChange={(checked) =>
                                updateCartPage({ show_vouchers: checked === true })
                              }
                            />
                            <span>Hiện khung áp dụng mã giảm giá</span>
                          </label>
                          <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
                            <Checkbox
                              checked={config.pages.cart.show_addons}
                              onCheckedChange={(checked) =>
                                updateCartPage({ show_addons: checked === true })
                              }
                            />
                            <span>Gợi ý mua kèm</span>
                          </label>
                        </div>
                      </div>

                      {/* Info */}
                      <div className="space-y-2.5 rounded-lg border border-border bg-muted/35 p-3">
                        <h3 className="text-xs font-semibold text-foreground">
                          Thông tin (/about)
                        </h3>
                        <Field className="gap-1">
                          <FieldLabel htmlFor="pg-info-layout" className="text-xs font-medium">
                            Bố cục trang thông tin
                          </FieldLabel>
                          <Select
                            value={config.pages.info.layout}
                            onValueChange={(v) => updateInfoPage({ layout: v as SiteInfoLayout })}
                          >
                            <SelectTrigger id="pg-info-layout" size="sm" className="w-full bg-card">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {INFO_LAYOUT_OPTIONS.map((opt) => (
                                <SelectItem key={opt.value} value={opt.value}>
                                  {opt.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </Field>
                        <div className="space-y-2 pt-0.5">
                          <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
                            <Checkbox
                              checked={config.pages.info.show_factory_profile}
                              onCheckedChange={(checked) =>
                                updateInfoPage({ show_factory_profile: checked === true })
                              }
                            />
                            <span>Hồ sơ xưởng sản xuất</span>
                          </label>
                          <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
                            <Checkbox
                              checked={config.pages.info.show_toc}
                              onCheckedChange={(checked) =>
                                updateInfoPage({ show_toc: checked === true })
                              }
                            />
                            <span>Mục lục điều hướng</span>
                          </label>
                          <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
                            <Checkbox
                              checked={config.pages.info.show_showcase}
                              onCheckedChange={(checked) =>
                                updateInfoPage({ show_showcase: checked === true })
                              }
                            />
                            <span>Sản phẩm tiêu biểu cuối trang</span>
                          </label>
                        </div>
                      </div>
                    </AccordionContent>
                  </AccordionItem>

                  {/* Group 5: Sections & Blocks across 5 Pages */}
                  <AccordionItem value="sections">
                    <AccordionTrigger className="items-center py-3.5 hover:no-underline">
                      <span className="flex items-center gap-2 font-semibold text-foreground">
                        <span>Khối &amp; thành phần (5 trang)</span>
                        <Badge variant="neutral" className="tabular-nums">
                          {totalSectionsCount}/{MAX_TOTAL_SECTIONS}
                        </Badge>
                      </span>
                    </AccordionTrigger>
                    <AccordionContent className="space-y-3">
                      <div
                        className="flex flex-wrap items-center gap-1.5"
                        role="tablist"
                        aria-label="Chọn trang cần chỉnh khối"
                      >
                        {TEMPLATE_PAGE_TABS.map((tab) => {
                          const count = getPageSections(config, tab.key).length;
                          const active = sectionPageKey === tab.key;
                          return (
                            <button
                              key={tab.key}
                              type="button"
                              role="tab"
                              aria-selected={active}
                              onClick={() => {
                                setSectionPageKey(tab.key);
                                setPreviewPage(tab.key);
                                const nextSecs = getPageSections(config, tab.key);
                                setSelectedSectionId(nextSecs[0]?.id ?? null);
                              }}
                              className={cn(
                                "inline-flex min-h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                                active
                                  ? "border-brand/40 bg-badge-info-bg font-semibold text-badge-info-ink"
                                  : "border-border bg-muted/40 text-muted-foreground hover:bg-secondary hover:text-foreground"
                              )}
                            >
                              <span>{tab.shortLabel}</span>
                              <span className="tabular-nums opacity-80">{count}</span>
                            </button>
                          );
                        })}
                      </div>

                      <div>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={!canAddMoreSectionsOnPage}
                          onClick={() =>
                            setAddSectionInsertIndex(
                              resolveDefaultInsertIndex(
                                activePageSections,
                                selectedSection?.id ?? selectedSectionId
                              )
                            )
                          }
                          className="min-h-10 w-full md:min-h-8"
                        >
                          <Plus className="size-4" aria-hidden="true" />
                          <span>Thêm khối</span>
                        </Button>
                      </div>

                      {activePageSections.length === 0 ? (
                        <div className="rounded-lg border border-dashed border-border bg-muted/35 p-3 text-xs text-muted-foreground">
                          Chưa có khối nội dung cho {activePageMeta.label}.
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {activePageSections.map((sec, idx) => {
                            const isSelected = selectedSection?.id === sec.id;
                            const blockCount = sec.blocks?.length ?? 0;
                            const variantLabel = sec.variant
                              ? (SECTION_VARIANT_LABELS[sec.variant] ?? sec.variant)
                              : "";
                            const secHeading = getSectionHeadingPreview(sec);
                            const showDropBefore =
                              dropIndicator?.index === idx &&
                              dropIndicator.position === "before" &&
                              draggingSectionIdx !== null &&
                              draggingSectionIdx !== idx;
                            const showDropAfter =
                              dropIndicator?.index === idx &&
                              dropIndicator.position === "after" &&
                              draggingSectionIdx !== null &&
                              draggingSectionIdx !== idx;
                            return (
                              <div
                                key={sec.id}
                                className="space-y-1"
                                onDragOver={(e) => {
                                  if (draggingSectionIdx === null) return;
                                  e.preventDefault();
                                  e.dataTransfer.dropEffect = "move";
                                  const rect = e.currentTarget.getBoundingClientRect();
                                  const pos: "before" | "after" =
                                    e.clientY - rect.top < rect.height / 2 ? "before" : "after";
                                  setDropIndicator((prev) =>
                                    prev?.index === idx && prev.position === pos
                                      ? prev
                                      : { index: idx, position: pos }
                                  );
                                }}
                                onDragLeave={(e) => {
                                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                                    setDropIndicator((prev) => (prev?.index === idx ? null : prev));
                                  }
                                }}
                                onDrop={(e) => {
                                  e.preventDefault();
                                  if (draggingSectionIdx !== null && dropIndicator) {
                                    const targetIdx = resolveDropTargetIndex(
                                      draggingSectionIdx,
                                      dropIndicator.index,
                                      dropIndicator.position,
                                      activePageSections.length
                                    );
                                    handleMoveSectionTo(draggingSectionIdx, targetIdx);
                                  }
                                  setDraggingSectionIdx(null);
                                  setDropIndicator(null);
                                }}
                              >
                                {showDropBefore ? (
                                  <div
                                    aria-hidden="true"
                                    className="h-0.5 w-full rounded-full bg-brand"
                                  />
                                ) : null}
                                <div
                                  className={cn(
                                    "space-y-2 rounded-lg border p-2.5 transition-colors",
                                    isSelected
                                      ? "border-brand bg-badge-info-bg/35"
                                      : "border-border bg-muted/35 hover:border-input",
                                    draggingSectionIdx === idx ? "opacity-50" : ""
                                  )}
                                >
                                  <div className="flex items-start gap-1.5">
                                    <div
                                      draggable={activePageSections.length > 1}
                                      onDragStart={(e) => {
                                        setDraggingSectionIdx(idx);
                                        e.dataTransfer.effectAllowed = "move";
                                        e.dataTransfer.setData("text/plain", sec.id);
                                      }}
                                      onDragEnd={() => {
                                        setDraggingSectionIdx(null);
                                        setDropIndicator(null);
                                      }}
                                      title="Kéo để sắp xếp khối"
                                      aria-label={`Kéo để sắp xếp khối ${secHeading}`}
                                      className={cn(
                                        "mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground select-none",
                                        activePageSections.length > 1
                                          ? "cursor-grab hover:bg-secondary hover:text-foreground active:cursor-grabbing"
                                          : "cursor-default opacity-40"
                                      )}
                                    >
                                      <GripVertical className="size-4" aria-hidden="true" />
                                    </div>

                                    <button
                                      type="button"
                                      onClick={() => setSelectedSectionId(sec.id)}
                                      className="block min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                    >
                                      <span className="block truncate text-sm font-semibold text-foreground">
                                        {secHeading}
                                      </span>
                                      <span className="block truncate text-xs text-muted-foreground">
                                        {SECTION_V2_TYPE_META[sec.type].label}
                                        {variantLabel ? ` · ${variantLabel}` : ""}
                                        {blockCount > 0 ? ` · ${blockCount} thành phần` : ""} ·{" "}
                                        {sec.visible ? "Hiện" : "Ẩn"}
                                      </span>
                                    </button>
                                  </div>

                                  <div className="flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-1">
                                      <Button
                                        type="button"
                                        variant="outline"
                                        size="icon-xs"
                                        disabled={idx === 0}
                                        onClick={() => handleMoveSection(idx, -1)}
                                        aria-label="Di chuyển khối lên trên"
                                      >
                                        <ArrowUp className="size-3" aria-hidden="true" />
                                      </Button>
                                      <Button
                                        type="button"
                                        variant="outline"
                                        size="icon-xs"
                                        disabled={idx === activePageSections.length - 1}
                                        onClick={() => handleMoveSection(idx, 1)}
                                        aria-label="Di chuyển khối xuống dưới"
                                      >
                                        <ArrowDown className="size-3" aria-hidden="true" />
                                      </Button>
                                    </div>

                                    <DropdownMenu>
                                      <DropdownMenuTrigger asChild>
                                        <Button
                                          type="button"
                                          variant="outline"
                                          size="icon"
                                          aria-label={`Thao tác khối ${secHeading}`}
                                          className="size-10 rounded-full md:size-7"
                                        >
                                          <MoreHorizontal className="size-3.5" aria-hidden="true" />
                                        </Button>
                                      </DropdownMenuTrigger>
                                      <DropdownMenuContent align="end" className="w-52">
                                        <DropdownMenuItem
                                          disabled={idx === 0}
                                          onSelect={() => handleMoveSectionTo(idx, 0)}
                                        >
                                          <ArrowUpToLine className="size-4" aria-hidden="true" />
                                          <span>Lên đầu</span>
                                        </DropdownMenuItem>
                                        <DropdownMenuItem
                                          disabled={idx === activePageSections.length - 1}
                                          onSelect={() =>
                                            handleMoveSectionTo(idx, activePageSections.length - 1)
                                          }
                                        >
                                          <ArrowDownToLine className="size-4" aria-hidden="true" />
                                          <span>Xuống cuối</span>
                                        </DropdownMenuItem>
                                        <DropdownMenuSeparator />
                                        <DropdownMenuItem
                                          disabled={!canAddMoreSectionsOnPage}
                                          onSelect={() => setAddSectionInsertIndex(idx)}
                                        >
                                          <ArrowUp className="size-4" aria-hidden="true" />
                                          <span>Thêm khối phía trên</span>
                                        </DropdownMenuItem>
                                        <DropdownMenuItem
                                          disabled={!canAddMoreSectionsOnPage}
                                          onSelect={() => setAddSectionInsertIndex(idx + 1)}
                                        >
                                          <ArrowDown className="size-4" aria-hidden="true" />
                                          <span>Thêm khối phía dưới</span>
                                        </DropdownMenuItem>
                                        <DropdownMenuSeparator />
                                        <DropdownMenuItem
                                          onSelect={() => handleToggleSectionVisibility(sec.id)}
                                        >
                                          {sec.visible ? (
                                            <EyeOff className="size-4" aria-hidden="true" />
                                          ) : (
                                            <Eye className="size-4" aria-hidden="true" />
                                          )}
                                          <span>{sec.visible ? "Ẩn khối" : "Hiện khối"}</span>
                                        </DropdownMenuItem>
                                        <DropdownMenuItem
                                          variant="destructive"
                                          onSelect={() => handleDeleteSection(sec.id)}
                                        >
                                          <Trash2 className="size-4" aria-hidden="true" />
                                          <span>Xóa khối</span>
                                        </DropdownMenuItem>
                                      </DropdownMenuContent>
                                    </DropdownMenu>
                                  </div>
                                </div>
                                {showDropAfter ? (
                                  <div
                                    aria-hidden="true"
                                    className="h-0.5 w-full rounded-full bg-brand"
                                  />
                                ) : null}
                              </div>
                            );
                          })}
                        </div>
                      )}

                      <div ref={sectionEditorContainerRef}>
                        <SectionEditorPanel
                          section={selectedSection}
                          products={products}
                          categories={categories}
                          collections={collections}
                          onChange={(updated) =>
                            updateActivePageSections(
                              (prev) =>
                                prev.map((item) => (item.id === updated.id ? updated : item)),
                              `section:${updated.id}`
                            )
                          }
                        />
                      </div>
                    </AccordionContent>
                  </AccordionItem>
                </Accordion>
              </CardContent>
            </Card>

            {/* Right Sticky Live Preview */}
            <Card
              aria-label="Xem trước trực tiếp website"
              className="gap-0 overflow-hidden py-0 lg:sticky lg:top-18"
            >
              <PreviewToolbar
                activePage={previewPage}
                onPageChange={(nextPage) => {
                  setPreviewPage(nextPage);
                  setSectionPageKey(nextPage);
                  const nextSecs = getPageSections(config, nextPage);
                  setSelectedSectionId(nextSecs[0]?.id ?? null);
                }}
                device={previewDevice}
                onDeviceChange={handlePreviewDeviceChange}
              />

              {previewDataset.products.length === 0 ? (
                <div className="border-b border-border bg-muted/40 px-4 py-2 text-xs text-muted-foreground">
                  Cửa hàng chưa có sản phẩm đang bán nên một số khối sẽ trống trên website.
                </div>
              ) : null}

              <div className="overflow-hidden bg-muted/60 p-3 sm:p-4">
                <SitePreviewFrame
                  device={previewDevice}
                  title={`Xem trước trực tiếp website (${previewDevice}px)`}
                  hostLabel={activeHostDisplay}
                  showChromeBar={true}
                  resetScrollKey={`${config.template_id}:${previewPage}:${previewDevice}`}
                  viewportHeight={600}
                  selectableSectionIds={selectablePreviewSectionIds}
                  selectedSectionId={selectedPreviewSectionId}
                  onSelectSection={handleSelectSectionFromPreview}
                >
                  <SitePreviewContent
                    config={config}
                    page={previewPage}
                    shop={previewDataset.shop}
                    products={previewDataset.products}
                    categories={previewDataset.categories}
                    vouchers={previewDataset.vouchers}
                    skuAttributesById={previewDataset.skuAttributesById}
                    collectionProductsBySlug={collectionProductsBySlug}
                    platformOrigin={platformOrigin}
                    hasFlashSale={previewDataset.hasFlashSale}
                  />
                </SitePreviewFrame>
              </div>
            </Card>
          </div>
        </TabsContent>

        {/* MODE 2b: Điều hướng (Menu đầu trang & cột chân trang) */}
        <TabsContent value="navigation">
          <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(420px,0.95fr)]">
            <SiteNavigationEditor
              navigation={config.navigation}
              onChange={(nextNav) => {
                pushConfig((prev) => ({ ...prev, navigation: nextNav }), "navigation");
                setFormError(null);
              }}
              sitePages={sitePages}
              collections={collections}
              products={products}
              headerStyle={config.layout.header_style}
              disabled={savingDraft || publishing}
            />

            <Card
              aria-label="Xem trước điều hướng website"
              className="gap-0 overflow-hidden py-0 xl:sticky xl:top-18"
            >
              <div className="border-b border-border px-4 py-2.5 text-xs font-medium text-muted-foreground">
                Xem trước trực tiếp thanh điều hướng và chân trang
              </div>
              {previewDataset.products.length === 0 ? (
                <div className="border-b border-border bg-muted/40 px-4 py-2 text-xs text-muted-foreground">
                  Cửa hàng chưa có sản phẩm đang bán nên một số khối sẽ trống trên website.
                </div>
              ) : null}
              <div className="overflow-hidden bg-muted/60 p-3 sm:p-4">
                <SitePreviewFrame
                  device={previewDevice}
                  title="Xem trước điều hướng website"
                  hostLabel={activeHostDisplay}
                  showChromeBar={true}
                  resetScrollKey={`nav:${config.template_id}:${previewDevice}`}
                  viewportHeight={560}
                >
                  <SitePreviewContent
                    config={config}
                    page="home"
                    shop={previewDataset.shop}
                    products={previewDataset.products}
                    categories={previewDataset.categories}
                    vouchers={previewDataset.vouchers}
                    skuAttributesById={previewDataset.skuAttributesById}
                    collectionProductsBySlug={collectionProductsBySlug}
                    platformOrigin={platformOrigin}
                    hasFlashSale={previewDataset.hasFlashSale}
                  />
                </SitePreviewFrame>
              </div>
            </Card>
          </div>
        </TabsContent>

        {/* MODE 2c: SEO trang chủ */}
        <TabsContent value="seo">
          <SiteSeoEditor
            config={config}
            shopName={activeShop?.name ?? ""}
            shopDescription={activeShop?.description ?? ""}
            hostDisplay={activeHostDisplay}
            published={isPublished}
            pages={sitePages}
            products={products}
            onChange={(nextSeo) => {
              pushConfig((prev) => ({ ...prev, seo: nextSeo }), "seo");
              setFormError(null);
            }}
            disabled={savingDraft || publishing}
          />
        </TabsContent>

        {/* MODE 3: Mã JSON */}
        <TabsContent value="code">
          <TemplateCodeEditorTab
            config={config}
            templates={templates}
            previewDataset={previewDataset}
            platformOrigin={platformOrigin}
            onValidConfigChange={(next) => {
              pushConfig(next, "code");
              setFormError(null);
            }}
            onNotify={(msg) => showToast(msg)}
          />
        </TabsContent>

        {/* MODE 4: Tên miền (A5 + subdomain moved here) */}
        <TabsContent value="domains">
          <SellerSiteDomainsSection
            site={site}
            initialDomains={domains}
            rootDomain={rootDomain}
            requestHost={requestHost}
            requestProto={requestProto}
            loadError={domainsLoadError}
            onDomainsChange={handleDomainsChange}
            onSwitchToTheme={() => setActiveTab("customize")}
            subdomainEditor={{
              value: subdomain,
              cleanSub,
              error: subdomainError,
              onChange: (nextVal) => {
                setSubdomain(nextVal);
                setFormError(null);
              },
              dirty,
              saving: savingDraft,
              onSaveDraft: () => void handleSaveDraftClick(),
            }}
          />
        </TabsContent>

        {/* MODE 5: Phiên bản (A1 + AlertDialog rollback confirmation) */}
        <TabsContent value="versions">
          {versions.length === 0 ? (
            <EmptyState
              icon={History}
              title="Chưa có phiên bản xuất bản"
              description='Lưu nháp và chọn "Xuất bản" ở thanh trên để tạo phiên bản v1 cho website cửa hàng.'
              action={
                site ? (
                  <Button variant="outline" size="sm" asChild>
                    <Link href="/seller/site/preview">Xem trước bản nháp</Link>
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <IndexTable
              toolbar={
                site ? (
                  <Button variant="outline" size="sm" asChild>
                    <Link href="/seller/site/preview">Xem trước bản nháp</Link>
                  </Button>
                ) : undefined
              }
              footer={
                <>
                  <span>Tổng {versions.length} phiên bản đã xuất bản</span>
                  <span>Chọn Khôi phục để quay lại một phiên bản trước</span>
                </>
              }
            >
              {/* Desktop table */}
              <div className="hidden md:block">
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead>Phiên bản</TableHead>
                      <TableHead>Mẫu</TableHead>
                      <TableHead>Thời gian</TableHead>
                      <TableHead>Ghi chú</TableHead>
                      <TableHead>Trạng thái</TableHead>
                      <TableHead className="text-right">Thao tác</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {versions.map((ver) => {
                      const isActive = site?.published_version_id === ver.id;
                      const isRolling = rollingBackId === ver.id;
                      const tplId = ver.config?.template_id || "legacy-v1";
                      const tplLabel =
                        templates.find((t) => t.id === tplId)?.name ||
                        (tplId === "legacy-v1" ? "Mẫu cũ" : tplId);
                      return (
                        <TableRow key={ver.id}>
                          <TableCell className="font-semibold text-foreground tabular-nums">
                            v{ver.version_number}
                          </TableCell>
                          <TableCell>
                            <Badge variant="neutral">{tplLabel}</Badge>
                          </TableCell>
                          <TableCell className="text-sm text-muted-foreground tabular-nums">
                            {ver.created_at ? formatDateTimeVi(ver.created_at) : "Không xác định"}
                          </TableCell>
                          <TableCell className="max-w-72 text-sm whitespace-normal text-foreground">
                            {ver.note || "Xuất bản cập nhật"}
                          </TableCell>
                          <TableCell>
                            <StatusBadge tone={isActive ? "success" : "neutral"}>
                              {isActive ? "Đang hiển thị" : "Lưu trữ"}
                            </StatusBadge>
                          </TableCell>
                          <TableCell className="text-right">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={isSuspended || isRolling || Boolean(rollingBackId)}
                              onClick={() => {
                                setFormError(null);
                                setRollbackNote("");
                                setRollbackTarget(ver);
                              }}
                            >
                              <RotateCcw className="size-3.5" aria-hidden="true" />
                              <span>{isRolling ? "Đang khôi phục..." : "Khôi phục"}</span>
                            </Button>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>

              {/* Mobile row cards (< 768px) */}
              <div className="md:hidden">
                {versions.map((ver) => {
                  const isActive = site?.published_version_id === ver.id;
                  const isRolling = rollingBackId === ver.id;
                  const tplId = ver.config?.template_id || "legacy-v1";
                  const tplLabel =
                    templates.find((t) => t.id === tplId)?.name ||
                    (tplId === "legacy-v1" ? "Mẫu cũ" : tplId);
                  return (
                    <IndexRowCard
                      key={ver.id}
                      title={`Phiên bản v${ver.version_number}`}
                      badge={
                        <StatusBadge tone={isActive ? "success" : "neutral"}>
                          {isActive ? "Đang hiển thị" : "Lưu trữ"}
                        </StatusBadge>
                      }
                      meta={
                        <div className="flex w-full flex-col gap-2 pt-0.5">
                          <span>
                            {tplLabel}
                            {ver.created_at ? ` · ${formatDateTimeVi(ver.created_at)}` : ""}
                          </span>
                          <span className="text-foreground">{ver.note || "Xuất bản cập nhật"}</span>
                          <div>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={isSuspended || isRolling || Boolean(rollingBackId)}
                              onClick={() => {
                                setFormError(null);
                                setRollbackNote("");
                                setRollbackTarget(ver);
                              }}
                              className="min-h-10"
                            >
                              <RotateCcw className="size-3.5" aria-hidden="true" />
                              <span>{isRolling ? "Đang khôi phục..." : "Khôi phục"}</span>
                            </Button>
                          </div>
                        </div>
                      }
                    />
                  );
                })}
              </div>
            </IndexTable>
          )}
        </TabsContent>
      </Tabs>

      {/* Publish Confirmation Dialog */}
      <Dialog
        open={publishOpen && !isSuspended}
        onOpenChange={(open) => {
          if (!publishing && !savingDraft) setPublishOpen(open);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Xuất bản website</DialogTitle>
            <DialogDescription>
              Bản nháp hiện tại sẽ được xuất bản công khai lên <strong>{activeHostDisplay}</strong>.
              Nếu nội dung cần duyệt, khách vẫn thấy bản cũ cho tới khi được duyệt.
            </DialogDescription>
          </DialogHeader>

          {formError && (
            <Alert variant="destructive">
              <AlertCircle className="size-4" aria-hidden="true" />
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          )}

          <Field className="gap-1.5">
            <FieldLabel htmlFor="publish-note-input">
              Ghi chú phiên bản xuất bản (tùy chọn)
            </FieldLabel>
            <Input
              id="publish-note-input"
              type="text"
              value={publishNote}
              maxLength={300}
              onChange={(e) => setPublishNote(e.target.value)}
              placeholder="Ví dụ: Cập nhật mẫu và bảng màu mới"
            />
            <FieldDescription className="text-xs">
              Ghi chú sẽ lưu trong mục Phiên bản để dễ đối chiếu và khôi phục sau này.
            </FieldDescription>
          </Field>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={publishing || savingDraft}
              onClick={() => setPublishOpen(false)}
            >
              Hủy
            </Button>
            <Button
              type="button"
              disabled={publishing || savingDraft}
              onClick={() => void handleConfirmPublish()}
            >
              {publishing ? "Đang xuất bản..." : dirty ? "Lưu nháp & xuất bản" : "Xuất bản"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Rollback Confirmation AlertDialog */}
      <AlertDialog
        open={rollbackTarget !== null}
        onOpenChange={(open) => {
          if (!open && !rollingBackId) setRollbackTarget(null);
        }}
      >
        <AlertDialogContent>
          {rollbackTarget ? (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  Khôi phục về phiên bản v{rollbackTarget.version_number}?
                </AlertDialogTitle>
                <AlertDialogDescription>
                  Website cửa hàng sẽ khôi phục về cấu hình phiên bản{" "}
                  <strong>v{rollbackTarget.version_number}</strong> (mẫu{" "}
                  <strong>{rollbackTargetTemplateLabel}</strong>). Thay đổi sẽ cập nhật cả bản nháp
                  và bản đang hiển thị. Nếu cần duyệt, website và bản nháp giữ nguyên cho tới khi
                  được duyệt.
                </AlertDialogDescription>
              </AlertDialogHeader>

              {formError && (
                <Alert variant="destructive">
                  <AlertCircle className="size-4" aria-hidden="true" />
                  <AlertDescription>{formError}</AlertDescription>
                </Alert>
              )}

              <Field className="gap-1.5">
                <FieldLabel htmlFor="rollback-note">Ghi chú khi khôi phục (tùy chọn)</FieldLabel>
                <Input
                  id="rollback-note"
                  type="text"
                  value={rollbackNote}
                  maxLength={300}
                  onChange={(e) => setRollbackNote(e.target.value)}
                  placeholder="Ví dụ: Quay lại bố cục tuần trước"
                />
              </Field>

              <AlertDialogFooter>
                <AlertDialogCancel disabled={Boolean(rollingBackId)}>Hủy</AlertDialogCancel>
                <AlertDialogAction
                  disabled={Boolean(rollingBackId)}
                  onClick={(e) => {
                    e.preventDefault();
                    void handleRollback(rollbackTarget);
                  }}
                >
                  {rollingBackId === rollbackTarget.id ? "Đang khôi phục..." : "Khôi phục"}
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          ) : null}
        </AlertDialogContent>
      </AlertDialog>

      {/* Unsaved Changes Leave-Page Confirmation AlertDialog (B2) */}
      <AlertDialog
        open={pendingNavigationHref !== null}
        onOpenChange={(open) => {
          if (!open) setPendingNavigationHref(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Có thay đổi chưa lưu</AlertDialogTitle>
            <AlertDialogDescription>
              Rời trang bây giờ thì các thay đổi chưa lưu sẽ mất.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Ở lại</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={handleConfirmLeave}>
              Rời trang, bỏ thay đổi
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Discard Unsaved Changes Confirmation AlertDialog (B2 + R1) */}
      <AlertDialog open={discardOpen} onOpenChange={setDiscardOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Bỏ các thay đổi chưa lưu?</AlertDialogTitle>
            <AlertDialogDescription>
              {savedDraft
                ? "Các chỉnh sửa từ lần lưu nháp gần nhất sẽ bị hủy và đưa về bản đã lưu."
                : "Các chỉnh sửa sẽ bị hủy và đưa về trạng thái ban đầu khi mở trang."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Hủy</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={handleConfirmDiscard}>
              Bỏ thay đổi
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Visual Section Picker Dialog (U7) */}
      <AddSectionPicker
        open={addSectionInsertIndex !== null}
        onOpenChange={(open) => {
          if (!open) setAddSectionInsertIndex(null);
        }}
        limitContext={sectionAddLimitContext}
        onSelectType={(type) => {
          const targetIndex =
            addSectionInsertIndex ??
            resolveDefaultInsertIndex(activePageSections, selectedSection?.id ?? selectedSectionId);
          handleInsertSectionAt(type, targetIndex);
        }}
      />
    </div>
  );
}
