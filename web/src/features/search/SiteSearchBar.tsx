"use client";

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { Clock, Command, Search, TrendingUp, X } from "lucide-react";
import { Money } from "@/components/app/Money";
import { useSession } from "@/components/SessionProvider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { imageSearchHref } from "./imageSearch";
import { ImageSearchButton, useImageSearch } from "./ImageSearchButton";
import {
  addRecentSearch,
  filterDistinctTrending,
  mergeRecentSearches,
  normalizeSearchHistoryResponse,
  normalizeSuggestResponse,
  parseRecentSearches,
  recentSearchStorageKey,
  resolveSuggestionNavigationTarget,
  type SearchSuggestion,
  type SiteSearchBarProps,
} from "./searchTypes";

const SiteSearchCommandDialog = dynamic(
  () => import("./SiteSearchCommandDialog").then((mod) => mod.SiteSearchCommandDialog),
  { ssr: false }
);

interface DropdownOption {
  id: string;
  text: string;
  kind: "recent" | "trending" | "query" | "product" | "category";
  categorySlug?: string;
  minPriceVnd?: number;
  maxPriceVnd?: number;
}

const KIND_LABELS: Record<Exclude<DropdownOption["kind"], "recent" | "trending">, string> = {
  query: "Gợi ý",
  product: "Sản phẩm",
  category: "Danh mục",
};

export function SiteSearchBar({
  brandName,
  shopId,
  initialQuery = "",
  compact = false,
  dropdownMode = "overlay",
  autoFocus = false,
  onNavigate,
  className,
}: SiteSearchBarProps) {
  const isInlineDropdown = dropdownMode === "inline";
  const showCommandTrigger = !isInlineDropdown;
  const router = useRouter();
  const { user, isAuthenticated } = useSession();
  const userId = user?.id ?? null;
  const listboxId = useId();
  const inputId = useId();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const trendingFetchedKeyRef = useRef<string | null>(null);
  const historyFetchedRef = useRef<boolean>(false);

  const shopScope = useMemo(
    () => shopId?.trim() || brandName.trim() || "site",
    [shopId, brandName]
  );
  const storageKey = useMemo(
    () => recentSearchStorageKey(shopId, brandName, userId),
    [shopId, brandName, userId]
  );
  const prevSessionRef = useRef<{ userId: string | null; storageKey: string }>({
    userId,
    storageKey,
  });

  const [value, setValue] = useState(initialQuery);
  const [open, setOpen] = useState(false);
  const [commandMounted, setCommandMounted] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [suggestions, setSuggestions] = useState<SearchSuggestion[]>([]);
  const [loading, setLoading] = useState(false);
  const [localRecentQueries, setLocalRecentQueries] = useState<string[]>([]);
  const [serverRecentQueries, setServerRecentQueries] = useState<string[]>([]);
  const [trendingQueries, setTrendingQueries] = useState<string[]>([]);
  const [activeIndex, setActiveIndex] = useState(-1);

  useEffect(() => {
    setValue(initialQuery);
  }, [initialQuery]);

  // Reset per-shop trending cache when switching shop context.
  useEffect(() => {
    trendingFetchedKeyRef.current = null;
    setTrendingQueries([]);
  }, [shopScope]);

  // Load recent search history for the active (shop, user) key; when userId changes
  // (logout or account switch), reset local/server history and delete the previous session's key.
  useEffect(() => {
    const prev = prevSessionRef.current;
    const userChanged = prev.userId !== userId;
    prevSessionRef.current = { userId, storageKey };

    if (userChanged) {
      try {
        window.sessionStorage.removeItem(prev.storageKey);
      } catch {
        // Storage may be unavailable in private browsing or restricted contexts.
      }
      setLocalRecentQueries([]);
      setServerRecentQueries([]);
      historyFetchedRef.current = false;
      return;
    }

    try {
      const raw = window.sessionStorage.getItem(storageKey);
      setLocalRecentQueries(parseRecentSearches(raw));
    } catch {
      setLocalRecentQueries([]);
    }
  }, [storageKey, userId]);

  const persistRecent = useCallback(
    (nextList: string[]) => {
      setLocalRecentQueries(nextList);
      try {
        if (nextList.length === 0) {
          window.sessionStorage.removeItem(storageKey);
        } else {
          window.sessionStorage.setItem(storageKey, JSON.stringify(nextList));
        }
      } catch {
        // Storage may be unavailable in private browsing or restricted contexts.
      }
    },
    [storageKey]
  );

  // Load real per-shop trending keywords & signed-in server search history when focusing an empty box.
  useEffect(() => {
    const trimmed = value.trim();
    if ((!open && !commandOpen) || trimmed.length > 0) return;

    const needTrending = trendingFetchedKeyRef.current !== shopScope;
    const needHistory = isAuthenticated && !historyFetchedRef.current;
    if (!needTrending && !needHistory) return;

    const controller = new AbortController();

    if (needTrending) {
      fetch("/api/search/suggest", {
        method: "GET",
        headers: { Accept: "application/json" },
        cache: "no-store",
        signal: controller.signal,
      })
        .then(async (res) => {
          if (!res.ok) return;
          const raw = (await res.json().catch(() => null)) as unknown;
          if (!controller.signal.aborted) {
            trendingFetchedKeyRef.current = shopScope;
            setTrendingQueries(normalizeSuggestResponse(raw).trending);
          }
        })
        .catch(() => {
          // Keep empty trending list on transient failure; never fabricate keywords.
        });
    }

    if (needHistory) {
      fetch("/api/search/history?limit=6", {
        method: "GET",
        headers: { Accept: "application/json" },
        cache: "no-store",
        signal: controller.signal,
      })
        .then(async (res) => {
          if (!res.ok) return;
          const raw = (await res.json().catch(() => null)) as unknown;
          if (!controller.signal.aborted) {
            historyFetchedRef.current = true;
            setServerRecentQueries(normalizeSearchHistoryResponse(raw));
          }
        })
        .catch(() => {
          // Keep local sessionStorage recent history on transient failure.
        });
    }

    return () => {
      controller.abort();
    };
  }, [value, open, commandOpen, shopScope, isAuthenticated, userId]);

  // Close inline dropdown when clicking outside.
  useEffect(() => {
    const handlePointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
        setActiveIndex(-1);
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, []);

  // Keyboard shortcut Cmd/Ctrl+K opens lazy CommandDialog when bar is in main page flow.
  useEffect(() => {
    const handleGlobalKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k") return;
      if (rootRef.current?.closest('[role="dialog"]')) return;
      event.preventDefault();
      setOpen(false);
      setCommandMounted(true);
      setCommandOpen((prev) => !prev);
    };
    window.addEventListener("keydown", handleGlobalKey);
    return () => window.removeEventListener("keydown", handleGlobalKey);
  }, []);

  // Debounced live suggestions with AbortController (active for either inline dropdown or CommandDialog).
  useEffect(() => {
    const trimmed = value.trim();
    if ((!open && !commandOpen) || !trimmed) {
      setSuggestions([]);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(`/api/search/suggest?q=${encodeURIComponent(trimmed)}`, {
          method: "GET",
          headers: { Accept: "application/json" },
          cache: "no-store",
          signal: controller.signal,
        });
        if (!res.ok) {
          setSuggestions([]);
          return;
        }
        const raw = (await res.json().catch(() => null)) as unknown;
        if (!controller.signal.aborted) {
          setSuggestions(normalizeSuggestResponse(raw).suggestions);
        }
      } catch {
        if (!controller.signal.aborted) {
          setSuggestions([]);
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }, 200);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [value, open, commandOpen]);

  const trimmedValue = value.trim();
  const isShowingRecent = trimmedValue.length === 0;

  const recentQueries = useMemo(
    () => mergeRecentSearches(localRecentQueries, serverRecentQueries),
    [localRecentQueries, serverRecentQueries]
  );
  const visibleTrendingQueries = useMemo(
    () => filterDistinctTrending(trendingQueries, recentQueries),
    [trendingQueries, recentQueries]
  );

  const options: DropdownOption[] = useMemo(() => {
    if (isShowingRecent) {
      return [
        ...recentQueries.map((q, idx) => ({
          id: `${listboxId}-recent-${idx}`,
          text: q,
          kind: "recent" as const,
        })),
        ...visibleTrendingQueries.map((q, idx) => ({
          id: `${listboxId}-trending-${idx}`,
          text: q,
          kind: "trending" as const,
        })),
      ];
    }
    return suggestions.map((item, idx) => ({
      id: `${listboxId}-suggest-${idx}`,
      text: item.text,
      kind: item.kind,
      categorySlug: item.categorySlug,
      minPriceVnd: item.minPriceVnd,
      maxPriceVnd: item.maxPriceVnd,
    }));
  }, [isShowingRecent, recentQueries, visibleTrendingQueries, suggestions, listboxId]);

  useEffect(() => {
    setActiveIndex(-1);
  }, [options.length, trimmedValue]);

  const showDropdown =
    open && !commandOpen && (options.length > 0 || (!isShowingRecent && loading));

  const {
    busy: imageBusy,
    message: imageMessage,
    search: searchImage,
    cancel: cancelImageSearch,
  } = useImageSearch((result) => {
    setValue(result.q);
    router.push(imageSearchHref(result));
    onNavigate?.(result.q, { categorySlug: result.category });
  });

  const startImageSearch = (file: File) => {
    setOpen(false);
    setActiveIndex(-1);
    void searchImage(file);
  };

  const executeSearch = useCallback(
    (rawQuery: string) => {
      cancelImageSearch();
      const clean = rawQuery.trim();
      setValue(clean);
      setOpen(false);
      setCommandOpen(false);
      setActiveIndex(-1);

      if (clean) {
        persistRecent(addRecentSearch(localRecentQueries, clean));
        historyFetchedRef.current = false;
      }

      const target = clean ? `/search?q=${encodeURIComponent(clean)}` : "/search";
      router.push(target);
      onNavigate?.(clean);
    },
    [cancelImageSearch, localRecentQueries, onNavigate, persistRecent, router]
  );

  const executeOption = useCallback(
    (opt: Pick<DropdownOption, "kind" | "text" | "categorySlug">) => {
      if (opt.kind === "recent" || opt.kind === "trending") {
        executeSearch(opt.text);
        return;
      }
      cancelImageSearch();
      const target = resolveSuggestionNavigationTarget({
        kind: opt.kind,
        text: opt.text,
        categorySlug: opt.categorySlug,
      });
      setValue(target.queryText);
      setOpen(false);
      setCommandOpen(false);
      setActiveIndex(-1);
      if (target.recordRecentQuery && target.queryText) {
        persistRecent(addRecentSearch(localRecentQueries, target.queryText));
        historyFetchedRef.current = false;
      }
      router.push(target.href);
      onNavigate?.(
        target.queryText,
        target.categorySlug ? { categorySlug: target.categorySlug } : undefined
      );
    },
    [cancelImageSearch, executeSearch, localRecentQueries, onNavigate, persistRecent, router]
  );

  const handleQuickLink = useCallback(
    (href: string) => {
      setOpen(false);
      setCommandOpen(false);
      router.push(href);
      onNavigate?.("");
    },
    [onNavigate, router]
  );

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (showDropdown && activeIndex >= 0 && options[activeIndex]) {
      executeOption(options[activeIndex]);
      return;
    }
    executeSearch(value);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      if (options.length > 0) {
        setActiveIndex((prev) => (prev + 1) % options.length);
      }
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      if (options.length > 0) {
        setActiveIndex((prev) => (prev <= 0 ? options.length - 1 : prev - 1));
      }
    } else if (event.key === "Escape") {
      if (open) {
        event.preventDefault();
        setOpen(false);
        setActiveIndex(-1);
      }
    } else if (event.key === "Enter" && showDropdown && activeIndex >= 0 && options[activeIndex]) {
      event.preventDefault();
      executeOption(options[activeIndex]);
    }
  };

  const handlePaste = (event: React.ClipboardEvent<HTMLInputElement>) => {
    // Office apps copy a picture next to the text: the text wins.
    if (event.clipboardData.getData("text/plain")) return;
    const photo = Array.from(event.clipboardData.files).find((f) => f.type.startsWith("image/"));
    if (!photo) return;
    event.preventDefault();
    startImageSearch(photo);
  };

  const handleClearInput = () => {
    setValue("");
    setSuggestions([]);
    setActiveIndex(-1);
    setOpen(true);
    inputRef.current?.focus();
  };

  const handleClearHistory = (event?: React.MouseEvent<HTMLButtonElement>) => {
    event?.preventDefault();
    persistRecent([]);
    setServerRecentQueries([]);
    historyFetchedRef.current = true;
    setActiveIndex(-1);
    inputRef.current?.focus();
    if (isAuthenticated) {
      void fetch("/api/search/history", { method: "DELETE" }).catch(() => undefined);
    }
  };

  const handleOpenCommand = () => {
    setOpen(false);
    setCommandMounted(true);
    setCommandOpen(true);
  };

  const activeOptionId =
    showDropdown && activeIndex >= 0 && options[activeIndex] ? options[activeIndex].id : undefined;

  return (
    <div ref={rootRef} className={cn("relative w-full min-w-0", className)}>
      <form
        className="flex w-full min-w-0 items-stretch gap-2"
        role="search"
        aria-label={`Tìm kiếm tại ${brandName}`}
        onSubmit={handleSubmit}
      >
        <label htmlFor={inputId} className="sr-only">
          Tìm kiếm sản phẩm tại {brandName}
        </label>

        <div className="relative flex min-w-0 flex-1 items-center">
          <Search
            className={cn(
              "pointer-events-none absolute left-3 text-muted-foreground",
              compact ? "size-4" : "size-5"
            )}
            aria-hidden="true"
          />

          <input
            ref={inputRef}
            id={inputId}
            type="search"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={showDropdown}
            aria-controls={listboxId}
            aria-activedescendant={activeOptionId}
            autoComplete="off"
            autoFocus={autoFocus}
            spellCheck={false}
            maxLength={200}
            className={cn(
              "w-full min-w-0 rounded-md border border-input bg-card text-foreground transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:outline-none [&::-webkit-search-cancel-button]:appearance-none",
              compact ? "h-10 pl-9 text-sm" : "h-11 pl-10 text-base",
              value.length > 0
                ? showCommandTrigger
                  ? "pr-21 sm:pr-36"
                  : "pr-21"
                : showCommandTrigger
                  ? "pr-11 sm:pr-24"
                  : "pr-11"
            )}
            placeholder="Tìm sản phẩm..."
            value={value}
            onFocus={() => setOpen(true)}
            onChange={(e) => {
              setValue(e.target.value);
              cancelImageSearch();
              if (!open) setOpen(true);
            }}
            onPaste={handlePaste}
            onKeyDown={handleKeyDown}
          />

          <div className="absolute right-0.5 flex items-center">
            {value.length > 0 && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-10 text-muted-foreground hover:text-foreground"
                onClick={handleClearInput}
                aria-label="Xóa từ khóa"
              >
                <X className="size-4" aria-hidden="true" />
              </Button>
            )}

            <ImageSearchButton busy={imageBusy} onPick={startImageSearch} />

            {showCommandTrigger && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="hidden h-10 min-w-10 gap-1 px-2.5 text-xs text-muted-foreground hover:text-foreground sm:inline-flex [@media(pointer:coarse)]:hidden"
                onClick={handleOpenCommand}
                aria-label={`Mở hộp thoại tìm nhanh tại ${brandName}`}
                title="Tìm nhanh (⌘K)"
              >
                <Command className="size-3.5" aria-hidden="true" />
                <span>K</span>
              </Button>
            )}
          </div>
        </div>

        <Button
          type="submit"
          className={cn(
            "shrink-0 font-semibold whitespace-nowrap",
            compact ? "h-10 px-4 text-sm" : "h-11 px-3.5 text-base sm:px-5"
          )}
        >
          {compact ? "Tìm" : "Tìm kiếm"}
        </Button>
      </form>

      <div role="status">
        {imageBusy ? (
          <span className="sr-only">Đang tìm theo ảnh…</span>
        ) : imageMessage ? (
          <p className="mt-2 text-sm text-foreground">{imageMessage}</p>
        ) : null}
      </div>

      {showDropdown && (
        <div
          className={cn(
            "overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground",
            isInlineDropdown
              ? "mt-2.5 w-full"
              : "absolute top-full right-0 left-0 z-50 mt-1.5 shadow-overlay"
          )}
          data-slot="search-suggest"
          data-dropdown-mode={dropdownMode}
        >
          {isShowingRecent ? (
            <div
              id={listboxId}
              role="listbox"
              aria-label="Tìm kiếm gần đây và phổ biến"
              className={cn(
                "overflow-y-auto",
                isInlineDropdown ? "max-h-64 sm:max-h-72" : "max-h-80"
              )}
            >
              {recentQueries.length > 0 && (
                <>
                  <div
                    role="presentation"
                    className="flex items-center justify-between gap-3 border-b border-border bg-muted/60 px-3.5 py-2.5"
                  >
                    <span className="text-sm font-semibold text-muted-foreground">
                      Tìm kiếm gần đây
                    </span>
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      className="h-auto p-0 text-sm font-semibold text-brand"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={handleClearHistory}
                    >
                      Xóa lịch sử
                    </Button>
                  </div>
                  <div role="presentation" className="py-1">
                    {options.slice(0, recentQueries.length).map((opt, idx) => {
                      const isActive = idx === activeIndex;
                      return (
                        <div
                          key={opt.id}
                          id={opt.id}
                          role="option"
                          aria-selected={isActive}
                          className={cn(
                            "flex min-h-11 cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-sm transition-colors",
                            isActive
                              ? "bg-accent text-accent-foreground"
                              : "text-foreground hover:bg-accent/70 hover:text-accent-foreground"
                          )}
                          onMouseEnter={() => setActiveIndex(idx)}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            executeSearch(opt.text);
                          }}
                        >
                          <span className="flex min-w-0 flex-1 items-center gap-2.5">
                            <span className="shrink-0 text-muted-foreground" aria-hidden="true">
                              <Clock className="size-4" />
                            </span>
                            <span className="truncate text-base">{opt.text}</span>
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}

              {visibleTrendingQueries.length > 0 && (
                <>
                  <div
                    role="presentation"
                    className={cn(
                      "flex items-center justify-between gap-3 border-b border-border bg-muted/60 px-3.5 py-2.5",
                      recentQueries.length > 0 && "border-t"
                    )}
                  >
                    <span className="text-sm font-semibold text-muted-foreground">
                      Tìm kiếm phổ biến
                    </span>
                  </div>
                  <div role="presentation" className="py-1">
                    {options.slice(recentQueries.length).map((opt, offset) => {
                      const idx = recentQueries.length + offset;
                      const isActive = idx === activeIndex;
                      return (
                        <div
                          key={opt.id}
                          id={opt.id}
                          role="option"
                          aria-selected={isActive}
                          className={cn(
                            "flex min-h-11 cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-sm transition-colors",
                            isActive
                              ? "bg-accent text-accent-foreground"
                              : "text-foreground hover:bg-accent/70 hover:text-accent-foreground"
                          )}
                          onMouseEnter={() => setActiveIndex(idx)}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            executeSearch(opt.text);
                          }}
                        >
                          <span className="flex min-w-0 flex-1 items-center gap-2.5">
                            <span className="shrink-0 text-muted-foreground" aria-hidden="true">
                              <TrendingUp className="size-4" />
                            </span>
                            <span className="truncate text-base">{opt.text}</span>
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-3 border-b border-border bg-muted/60 px-3.5 py-2.5">
                <span className="text-sm font-semibold text-muted-foreground">
                  {loading && options.length === 0 ? "Đang tìm gợi ý..." : "Gợi ý tìm kiếm"}
                </span>
              </div>

              {options.length > 0 && (
                <ul
                  id={listboxId}
                  role="listbox"
                  aria-label="Gợi ý tìm kiếm"
                  className={cn(
                    "overflow-y-auto py-1",
                    isInlineDropdown ? "max-h-64 sm:max-h-72" : "max-h-80"
                  )}
                >
                  {options.map((opt, idx) => {
                    const isActive = idx === activeIndex;
                    const hasPrice = Boolean(opt.minPriceVnd && opt.minPriceVnd > 0);
                    return (
                      <li
                        key={opt.id}
                        id={opt.id}
                        role="option"
                        aria-selected={isActive}
                        className={cn(
                          "flex min-h-11 cursor-pointer items-start justify-between gap-2.5 px-3 py-2.5 text-sm transition-colors sm:items-center sm:gap-3 sm:px-3.5",
                          isActive
                            ? "bg-accent text-accent-foreground"
                            : "text-foreground hover:bg-accent/70 hover:text-accent-foreground"
                        )}
                        onMouseEnter={() => setActiveIndex(idx)}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          executeOption(opt);
                        }}
                      >
                        <span className="flex min-w-0 flex-1 items-start gap-2.5 sm:items-center">
                          <span
                            className="mt-0.5 shrink-0 text-muted-foreground sm:mt-0"
                            aria-hidden="true"
                          >
                            <Search className="size-4" />
                          </span>
                          <span className="line-clamp-2 text-sm leading-snug sm:text-base">
                            {opt.text}
                          </span>
                        </span>
                        <span className="flex shrink-0 items-center gap-2 pt-0.5 sm:pt-0">
                          {hasPrice ? (
                            <Money vnd={opt.minPriceVnd!} maxVnd={opt.maxPriceVnd} size="sm" />
                          ) : null}
                          {opt.kind !== "recent" && opt.kind !== "trending" && (
                            <Badge
                              variant="secondary"
                              className={cn(
                                "px-2 py-0 text-xs",
                                opt.kind === "product" && hasPrice && "hidden sm:inline-flex"
                              )}
                            >
                              {KIND_LABELS[opt.kind]}
                            </Badge>
                          )}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}
        </div>
      )}

      {commandMounted && (
        <SiteSearchCommandDialog
          open={commandOpen}
          onOpenChange={setCommandOpen}
          brandName={brandName}
          query={value}
          onQueryChange={setValue}
          suggestions={suggestions}
          loading={loading}
          recentQueries={recentQueries}
          trendingQueries={visibleTrendingQueries}
          onSelectQuery={executeSearch}
          onSelectSuggestion={executeOption}
          onClearHistory={() => handleClearHistory()}
          onQuickLink={handleQuickLink}
        />
      )}
    </div>
  );
}
