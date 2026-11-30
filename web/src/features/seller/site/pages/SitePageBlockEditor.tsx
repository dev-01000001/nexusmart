"use client";

import React from "react";
import {
  ArrowDown,
  ArrowUp,
  HelpCircle,
  Heading2,
  Image as ImageIcon,
  List,
  Plus,
  Text,
  Trash2,
} from "lucide-react";
import { SingleMediaUploadButton } from "@/components/app";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  MAX_PAGE_BLOCKS,
  MAX_PAGE_BLOCKS_BYTES,
  PAGE_IMAGE_ASPECT_OPTIONS,
  SITE_PAGE_BLOCK_META,
  SITE_PAGE_BLOCK_ORDER,
  createDefaultPageBlock,
  estimateBlocksByteLength,
  type SitePageBlockType,
  type SitePageBlockWithId,
} from "./pageBlockUtils";

const AUTO_ASPECT_VALUE = "__auto__";

const BLOCK_ICONS: Record<SitePageBlockType, React.ComponentType<{ className?: string }>> = {
  heading: Heading2,
  paragraph: Text,
  list: List,
  image: ImageIcon,
  faq: HelpCircle,
};

export interface SitePageBlockEditorProps {
  blocks: SitePageBlockWithId[];
  errors: Record<string, string>;
  disabled?: boolean;
  onChange: (next: SitePageBlockWithId[]) => void;
}

export function SitePageBlockEditor({
  blocks,
  errors,
  disabled = false,
  onChange,
}: SitePageBlockEditorProps) {
  const byteLen = estimateBlocksByteLength(blocks);
  const byteKb = (byteLen / 1024).toFixed(1);
  const overBytes = byteLen > MAX_PAGE_BLOCKS_BYTES;

  const handleAddBlock = (type: SitePageBlockType) => {
    if (blocks.length >= MAX_PAGE_BLOCKS) return;
    const ids = new Set(blocks.map((b) => b.id));
    onChange([...blocks, createDefaultPageBlock(type, ids)]);
  };

  const handleMoveBlock = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= blocks.length) return;
    const copy = [...blocks];
    const [moved] = copy.splice(index, 1);
    copy.splice(target, 0, moved);
    onChange(copy);
  };

  const handleDeleteBlock = (id: string) => {
    onChange(blocks.filter((b) => b.id !== id));
  };

  const updateBlock = (index: number, nextBlock: SitePageBlockWithId) => {
    onChange(blocks.map((b, i) => (i === index ? nextBlock : b)));
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Nội dung trang</CardTitle>
        <CardDescription>
          Xây dựng nội dung bằng 5 loại khối an toàn. Chọn loại khối bên dưới để thêm và dùng nút
          mũi tên để sắp xếp thứ tự hiển thị.
        </CardDescription>
        <CardAction>
          <div className="flex items-center gap-1.5">
            <Badge variant="neutral" className="tabular-nums">
              {blocks.length}/{MAX_PAGE_BLOCKS} khối
            </Badge>
            <Badge variant={overBytes ? "critical" : "neutral"} className="tabular-nums">
              {byteKb}/64 KB
            </Badge>
          </div>
        </CardAction>
      </CardHeader>

      <CardContent className="space-y-4">
        {/* Add block toolbar */}
        <div
          role="toolbar"
          aria-label="Thêm khối nội dung"
          className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/35 p-2.5"
        >
          <span className="px-1 text-xs font-medium text-muted-foreground">Thêm khối:</span>
          {SITE_PAGE_BLOCK_ORDER.map((type) => {
            const Icon = BLOCK_ICONS[type];
            return (
              <Button
                key={type}
                type="button"
                variant="outline"
                size="xs"
                disabled={disabled || blocks.length >= MAX_PAGE_BLOCKS}
                onClick={() => handleAddBlock(type)}
                className="h-8 gap-1.5 bg-card px-2.5 text-xs"
              >
                <Icon className="size-3.5" aria-hidden="true" />
                <span>{SITE_PAGE_BLOCK_META[type].label}</span>
              </Button>
            );
          })}
        </div>

        {errors.blocks ? <FieldError>{errors.blocks}</FieldError> : null}

        {blocks.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border bg-muted/20 px-4 py-8 text-center">
            <p className="text-sm font-medium text-foreground">Trang chưa có khối nội dung nào</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Chọn Tiêu đề, Đoạn văn, Danh sách, Hình ảnh hoặc Hỏi đáp (FAQ) ở thanh trên để bắt đầu
              soạn nội dung.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {blocks.map((block, index) => {
              const Icon = BLOCK_ICONS[block.type];
              const meta = SITE_PAGE_BLOCK_META[block.type];
              const prefix = `blocks.${index}`;

              return (
                <div
                  key={block.id}
                  className="space-y-3 rounded-xl border border-border bg-card p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/80 pb-2.5">
                    <div className="flex items-center gap-2">
                      <Badge variant="neutral" className="gap-1 rounded-sm">
                        <Icon className="size-3" aria-hidden="true" />
                        <span>{meta.label}</span>
                      </Badge>
                      <span className="text-xs text-muted-foreground tabular-nums">
                        Khối #{index + 1}
                      </span>
                    </div>

                    <div className="flex items-center gap-1">
                      <Button
                        type="button"
                        variant="outline"
                        size="icon-xs"
                        disabled={disabled || index === 0}
                        onClick={() => handleMoveBlock(index, -1)}
                        aria-label={`Di chuyển khối ${index + 1} lên trên`}
                      >
                        <ArrowUp className="size-3" aria-hidden="true" />
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="icon-xs"
                        disabled={disabled || index === blocks.length - 1}
                        onClick={() => handleMoveBlock(index, 1)}
                        aria-label={`Di chuyển khối ${index + 1} xuống dưới`}
                      >
                        <ArrowDown className="size-3" aria-hidden="true" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        disabled={disabled}
                        onClick={() => handleDeleteBlock(block.id)}
                        aria-label={`Xóa khối ${index + 1}`}
                        className="text-destructive hover:text-destructive"
                      >
                        <Trash2 className="size-3" aria-hidden="true" />
                        <span>Xóa</span>
                      </Button>
                    </div>
                  </div>

                  {errors[prefix] ? (
                    <FieldError className="text-xs">{errors[prefix]}</FieldError>
                  ) : null}

                  {/* Block type 1: Heading */}
                  {block.type === "heading" ? (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-[160px_minmax(0,1fr)]">
                      <Field className="gap-1.5">
                        <FieldLabel htmlFor={`${block.id}-level`} className="text-xs font-medium">
                          Cấp tiêu đề
                        </FieldLabel>
                        <Select
                          value={block.props.level}
                          disabled={disabled}
                          onValueChange={(val) =>
                            updateBlock(index, {
                              ...block,
                              props: { ...block.props, level: val === "h3" ? "h3" : "h2" },
                            })
                          }
                        >
                          <SelectTrigger
                            id={`${block.id}-level`}
                            size="sm"
                            className="w-full bg-card"
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="h2">Tiêu đề mục (H2)</SelectItem>
                            <SelectItem value="h3">Tiêu đề phụ (H3)</SelectItem>
                          </SelectContent>
                        </Select>
                      </Field>

                      <Field className="gap-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <FieldLabel htmlFor={`${block.id}-text`} className="text-xs font-medium">
                            Nội dung tiêu đề
                          </FieldLabel>
                          <span className="text-[11px] text-muted-foreground tabular-nums">
                            {Array.from(block.props.text).length}/160
                          </span>
                        </div>
                        <Input
                          id={`${block.id}-text`}
                          type="text"
                          value={block.props.text}
                          maxLength={160}
                          disabled={disabled}
                          onChange={(e) =>
                            updateBlock(index, {
                              ...block,
                              props: { ...block.props, text: e.target.value },
                            })
                          }
                          placeholder="Ví dụ: Quy trình làm sạch và bảo quản sản phẩm"
                          className="bg-card"
                        />
                        {errors[`${prefix}.text`] ? (
                          <FieldError className="text-xs">{errors[`${prefix}.text`]}</FieldError>
                        ) : null}
                      </Field>
                    </div>
                  ) : null}

                  {/* Block type 2: Paragraph */}
                  {block.type === "paragraph" ? (
                    <Field className="gap-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <FieldLabel htmlFor={`${block.id}-text`} className="text-xs font-medium">
                          Nội dung đoạn văn
                        </FieldLabel>
                        <span className="text-[11px] text-muted-foreground tabular-nums">
                          {Array.from(block.props.text).length}/4000
                        </span>
                      </div>
                      <Textarea
                        id={`${block.id}-text`}
                        value={block.props.text}
                        maxLength={4000}
                        rows={4}
                        disabled={disabled}
                        onChange={(e) =>
                          updateBlock(index, {
                            ...block,
                            props: { text: e.target.value },
                          })
                        }
                        placeholder="Nhập nội dung đoạn văn. Xuống dòng hai lần để tách đoạn mới."
                        className="bg-card"
                      />
                      {errors[`${prefix}.text`] ? (
                        <FieldError className="text-xs">{errors[`${prefix}.text`]}</FieldError>
                      ) : null}
                    </Field>
                  ) : null}

                  {/* Block type 3: List */}
                  {block.type === "list" ? (
                    <div className="space-y-3">
                      <Field className="max-w-[240px] gap-1.5">
                        <FieldLabel htmlFor={`${block.id}-style`} className="text-xs font-medium">
                          Kiểu danh sách
                        </FieldLabel>
                        <Select
                          value={block.props.style}
                          disabled={disabled}
                          onValueChange={(val) =>
                            updateBlock(index, {
                              ...block,
                              props: {
                                ...block.props,
                                style: val === "ordered" ? "ordered" : "bullet",
                              },
                            })
                          }
                        >
                          <SelectTrigger
                            id={`${block.id}-style`}
                            size="sm"
                            className="w-full bg-card"
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="bullet">Gạch đầu dòng</SelectItem>
                            <SelectItem value="ordered">Đánh số thứ tự</SelectItem>
                          </SelectContent>
                        </Select>
                      </Field>

                      <div className="space-y-2">
                        {block.props.items.map((itemText, itemIdx) => (
                          <div key={`${block.id}-li-${itemIdx}`} className="space-y-1">
                            <div className="flex items-center gap-2">
                              <span className="w-6 shrink-0 text-right text-xs text-muted-foreground tabular-nums">
                                {block.props.style === "ordered" ? `${itemIdx + 1}.` : "•"}
                              </span>
                              <Input
                                aria-label={`Mục danh sách ${itemIdx + 1}`}
                                type="text"
                                value={itemText}
                                maxLength={300}
                                disabled={disabled}
                                onChange={(e) => {
                                  const nextItems = block.props.items.map((it, j) =>
                                    j === itemIdx ? e.target.value : it
                                  );
                                  updateBlock(index, {
                                    ...block,
                                    props: { ...block.props, items: nextItems },
                                  });
                                }}
                                placeholder={`Nhập mục ${itemIdx + 1}`}
                                className="h-8 bg-card text-[13px]"
                              />
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-xs"
                                disabled={disabled || block.props.items.length <= 1}
                                onClick={() => {
                                  if (block.props.items.length <= 1) return;
                                  updateBlock(index, {
                                    ...block,
                                    props: {
                                      ...block.props,
                                      items: block.props.items.filter((_, j) => j !== itemIdx),
                                    },
                                  });
                                }}
                                aria-label={`Xóa mục danh sách ${itemIdx + 1}`}
                                className="shrink-0 text-destructive hover:text-destructive"
                              >
                                <Trash2 className="size-3" aria-hidden="true" />
                              </Button>
                            </div>
                            {errors[`${prefix}.items.${itemIdx}`] ? (
                              <FieldError className="pl-8 text-xs">
                                {errors[`${prefix}.items.${itemIdx}`]}
                              </FieldError>
                            ) : null}
                          </div>
                        ))}
                      </div>

                      {errors[`${prefix}.items`] ? (
                        <FieldError className="text-xs">{errors[`${prefix}.items`]}</FieldError>
                      ) : null}

                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        disabled={disabled || block.props.items.length >= 30}
                        onClick={() =>
                          updateBlock(index, {
                            ...block,
                            props: { ...block.props, items: [...block.props.items, ""] },
                          })
                        }
                      >
                        <Plus className="size-3" aria-hidden="true" />
                        <span>Thêm mục danh sách</span>
                      </Button>
                    </div>
                  ) : null}

                  {/* Block type 4: Image */}
                  {block.type === "image" ? (
                    <div className="space-y-3">
                      <Field className="gap-1.5">
                        <FieldLabel htmlFor={`${block.id}-url`} className="text-xs font-medium">
                          Đường dẫn hình ảnh
                        </FieldLabel>
                        <Input
                          id={`${block.id}-url`}
                          type="text"
                          value={block.props.image_url}
                          maxLength={500}
                          disabled={disabled}
                          onChange={(e) =>
                            updateBlock(index, {
                              ...block,
                              props: { ...block.props, image_url: e.target.value },
                            })
                          }
                          placeholder="/media/shops/... hoặc https://..."
                          className="bg-card text-xs"
                        />
                        <SingleMediaUploadButton
                          label="Tải ảnh lên"
                          disabled={disabled}
                          onUploaded={(url) =>
                            updateBlock(index, {
                              ...block,
                              props: { ...block.props, image_url: url },
                            })
                          }
                        />
                        {errors[`${prefix}.image_url`] ? (
                          <FieldError className="text-xs">
                            {errors[`${prefix}.image_url`]}
                          </FieldError>
                        ) : null}
                      </Field>

                      {block.props.image_url.trim() && !errors[`${prefix}.image_url`] ? (
                        <div className="max-w-[320px] overflow-hidden rounded-lg border border-border bg-muted">
                          <img
                            src={block.props.image_url.trim()}
                            alt={block.props.alt || "Xem trước hình ảnh"}
                            className="aspect-video w-full object-cover"
                          />
                        </div>
                      ) : null}

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        <Field className="gap-1.5">
                          <FieldLabel
                            htmlFor={`${block.id}-aspect`}
                            className="text-xs font-medium"
                          >
                            Tỷ lệ khung hình
                          </FieldLabel>
                          <Select
                            value={block.props.aspect || AUTO_ASPECT_VALUE}
                            disabled={disabled}
                            onValueChange={(val) =>
                              updateBlock(index, {
                                ...block,
                                props: {
                                  ...block.props,
                                  aspect: (val === AUTO_ASPECT_VALUE ? "" : val) as
                                    "" | "16:9" | "4:3" | "3:4" | "1:1",
                                },
                              })
                            }
                          >
                            <SelectTrigger
                              id={`${block.id}-aspect`}
                              size="sm"
                              className="w-full bg-card"
                            >
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {PAGE_IMAGE_ASPECT_OPTIONS.map((opt) => (
                                <SelectItem
                                  key={opt.value || "auto"}
                                  value={opt.value || AUTO_ASPECT_VALUE}
                                >
                                  {opt.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </Field>

                        <Field className="gap-1.5">
                          <FieldLabel htmlFor={`${block.id}-alt`} className="text-xs font-medium">
                            Mô tả ảnh (alt)
                          </FieldLabel>
                          <Input
                            id={`${block.id}-alt`}
                            type="text"
                            value={block.props.alt}
                            maxLength={160}
                            disabled={disabled}
                            onChange={(e) =>
                              updateBlock(index, {
                                ...block,
                                props: { ...block.props, alt: e.target.value },
                              })
                            }
                            placeholder="Mô tả ngắn nội dung ảnh"
                            className="h-8 bg-card text-xs"
                          />
                          {errors[`${prefix}.alt`] ? (
                            <FieldError className="text-xs">{errors[`${prefix}.alt`]}</FieldError>
                          ) : null}
                        </Field>

                        <Field className="gap-1.5">
                          <FieldLabel
                            htmlFor={`${block.id}-caption`}
                            className="text-xs font-medium"
                          >
                            Chú thích ảnh
                          </FieldLabel>
                          <Input
                            id={`${block.id}-caption`}
                            type="text"
                            value={block.props.caption}
                            maxLength={240}
                            disabled={disabled}
                            onChange={(e) =>
                              updateBlock(index, {
                                ...block,
                                props: { ...block.props, caption: e.target.value },
                              })
                            }
                            placeholder="Chú thích hiển thị dưới ảnh"
                            className="h-8 bg-card text-xs"
                          />
                          {errors[`${prefix}.caption`] ? (
                            <FieldError className="text-xs">
                              {errors[`${prefix}.caption`]}
                            </FieldError>
                          ) : null}
                        </Field>
                      </div>
                    </div>
                  ) : null}

                  {/* Block type 5: FAQ */}
                  {block.type === "faq" ? (
                    <div className="space-y-3">
                      <Field className="gap-1.5">
                        <FieldLabel
                          htmlFor={`${block.id}-faq-title`}
                          className="text-xs font-medium"
                        >
                          Tiêu đề mục hỏi đáp (tùy chọn)
                        </FieldLabel>
                        <Input
                          id={`${block.id}-faq-title`}
                          type="text"
                          value={block.props.title}
                          maxLength={120}
                          disabled={disabled}
                          onChange={(e) =>
                            updateBlock(index, {
                              ...block,
                              props: { ...block.props, title: e.target.value },
                            })
                          }
                          placeholder="Ví dụ: Câu hỏi thường gặp"
                          className="bg-card"
                        />
                        {errors[`${prefix}.title`] ? (
                          <FieldError className="text-xs">{errors[`${prefix}.title`]}</FieldError>
                        ) : null}
                      </Field>

                      <div className="space-y-2.5">
                        {block.props.items.map((faqItem, faqIdx) => (
                          <div
                            key={`${block.id}-faq-${faqIdx}`}
                            className="space-y-2 rounded-lg border border-border bg-muted/25 p-3"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-foreground tabular-nums">
                                Câu hỏi #{faqIdx + 1}
                              </span>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-xs"
                                disabled={disabled || block.props.items.length <= 1}
                                onClick={() => {
                                  if (block.props.items.length <= 1) return;
                                  updateBlock(index, {
                                    ...block,
                                    props: {
                                      ...block.props,
                                      items: block.props.items.filter((_, j) => j !== faqIdx),
                                    },
                                  });
                                }}
                                aria-label={`Xóa câu hỏi ${faqIdx + 1}`}
                                className="text-destructive hover:text-destructive"
                              >
                                <Trash2 className="size-3" aria-hidden="true" />
                              </Button>
                            </div>

                            <Field className="gap-1">
                              <FieldLabel
                                htmlFor={`${block.id}-q-${faqIdx}`}
                                className="text-xs font-medium"
                              >
                                Câu hỏi
                              </FieldLabel>
                              <Input
                                id={`${block.id}-q-${faqIdx}`}
                                type="text"
                                value={faqItem.question}
                                maxLength={200}
                                disabled={disabled}
                                onChange={(e) => {
                                  const nextItems = block.props.items.map((it, j) =>
                                    j === faqIdx ? { ...it, question: e.target.value } : it
                                  );
                                  updateBlock(index, {
                                    ...block,
                                    props: { ...block.props, items: nextItems },
                                  });
                                }}
                                placeholder="Ví dụ: Sản phẩm có dùng được với máy rửa bát không?"
                                className="h-8 bg-card text-[13px]"
                              />
                              {errors[`${prefix}.items.${faqIdx}.question`] ? (
                                <FieldError className="text-xs">
                                  {errors[`${prefix}.items.${faqIdx}.question`]}
                                </FieldError>
                              ) : null}
                            </Field>

                            <Field className="gap-1">
                              <FieldLabel
                                htmlFor={`${block.id}-a-${faqIdx}`}
                                className="text-xs font-medium"
                              >
                                Câu trả lời
                              </FieldLabel>
                              <Textarea
                                id={`${block.id}-a-${faqIdx}`}
                                value={faqItem.answer}
                                maxLength={1500}
                                rows={3}
                                disabled={disabled}
                                onChange={(e) => {
                                  const nextItems = block.props.items.map((it, j) =>
                                    j === faqIdx ? { ...it, answer: e.target.value } : it
                                  );
                                  updateBlock(index, {
                                    ...block,
                                    props: { ...block.props, items: nextItems },
                                  });
                                }}
                                placeholder="Nhập câu trả lời ngắn gọn, rõ ràng cho khách hàng."
                                className="bg-card text-[13px]"
                              />
                              {errors[`${prefix}.items.${faqIdx}.answer`] ? (
                                <FieldError className="text-xs">
                                  {errors[`${prefix}.items.${faqIdx}.answer`]}
                                </FieldError>
                              ) : null}
                            </Field>
                          </div>
                        ))}
                      </div>

                      {errors[`${prefix}.items`] ? (
                        <FieldError className="text-xs">{errors[`${prefix}.items`]}</FieldError>
                      ) : null}

                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        disabled={disabled || block.props.items.length >= 20}
                        onClick={() =>
                          updateBlock(index, {
                            ...block,
                            props: {
                              ...block.props,
                              items: [...block.props.items, { question: "", answer: "" }],
                            },
                          })
                        }
                      >
                        <Plus className="size-3" aria-hidden="true" />
                        <span>Thêm câu hỏi</span>
                      </Button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
