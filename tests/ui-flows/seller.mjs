// Functional flows for Seller portal (/seller/**).
// Strictly uses role + visible Vietnamese text locators only.
import {
  assert,
  CREDS,
  gotoPage,
  loginViaBrowser,
  rootOrigin,
  waitAnyVisible,
} from "./lib.mjs";

const QA_PRODUCT_NAME = "QA-S9-San-pham-kiem-thu";

async function cleanupQaProducts(page, origin) {
  await gotoPage(page, `${origin}/seller/products`);
  const searchBox = page.getByRole("searchbox", {
    name: /Tìm sản phẩm hoặc mã SKU/i,
  });
  await searchBox.waitFor({ state: "visible", timeout: 10_000 });
  await searchBox.fill("QA-S9-");
  await page.waitForTimeout(900);

  for (let attempt = 0; attempt < 5; attempt++) {
    const deletableRow = page
      .getByRole("row")
      .filter({ hasText: /QA-S9-/i })
      .filter({ has: page.getByRole("button", { name: /^Xóa$|^Xoá$/i }) })
      .first();
    if (!(await deletableRow.isVisible().catch(() => false))) break;
    await deletableRow
      .getByRole("button", { name: /^Xóa$|^Xoá$/i })
      .first()
      .click({ timeout: 10_000 });
    const confirmBtn = await waitAnyVisible(
      [
        page.getByRole("button", { name: /Xác nhận xóa|Xác nhận xoá/i }),
        page
          .getByRole("alertdialog")
          .getByRole("button", { name: /^Xóa$|^Xoá$|Xác nhận/i }),
        page
          .getByRole("dialog")
          .getByRole("button", { name: /^Xóa$|^Xoá$|Xác nhận/i }),
      ],
      6_000,
    );
    await confirmBtn.click({ timeout: 10_000 });
    await page.waitForTimeout(1_000);
  }

  const clearBtn = page
    .getByRole("button", { name: /Xóa bộ lọc|Xoá bộ lọc/i })
    .first();
  if (await clearBtn.isVisible().catch(() => false)) {
    await clearBtn.click();
    await page.waitForTimeout(400);
  } else {
    await searchBox.fill("");
    await page.waitForTimeout(400);
  }
}

export async function buildSellerFlows({ browser, port }) {
  const origin = rootOrigin(port);
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    reducedMotion: "reduce",
  });
  const page = await ctx.newPage();
  await loginViaBrowser(page, `${origin}/login`, CREDS.seller);

  const flows = [
    {
      name: "seller:overview-seo-step",
      fn: async () => {
        await gotoPage(page, `${origin}/seller`);
        await page
          .getByRole("heading", { level: 1, name: /Tổng quan/i })
          .waitFor({ state: "visible" });
        const guideToggle = page.getByRole("button", {
          name: /hướng dẫn thiết lập/i,
        });
        // The guide leaves the page when every required step is done.
        if (!(await guideToggle.isVisible().catch(() => false))) {
          return "cửa hàng đã thiết lập xong, thẻ hướng dẫn không hiện";
        }
        const seoStep = page.getByRole("button", {
          name: /Tối ưu để khách tìm thấy trên Google/i,
        });
        if (!(await seoStep.isVisible().catch(() => false))) {
          await guideToggle.click();
        }
        await seoStep.waitFor({ state: "visible", timeout: 5_000 });
        if ((await seoStep.getAttribute("aria-expanded")) !== "true") {
          await seoStep.click();
        }
        await page.getByRole("link", { name: "Xem và sửa" }).click();
        await page.waitForURL(/\/seller\/site\?tab=seo/, { timeout: 15_000 });
        return "bước SEO mở tab Tối ưu tìm kiếm";
      },
    },
    {
      name: "seller:orders-filter",
      fn: async () => {
        await gotoPage(page, `${origin}/seller/orders`);
        await page
          .getByRole("heading", { level: 1, name: /Đơn hàng/i })
          .waitFor({ state: "visible" });
        const groups = [
          /Đã xác nhận/i,
          /Đang chuẩn bị/i,
          /Đang giao/i,
          /Đã giao \/ Hoàn tất/i,
          /Chờ thanh toán/i,
          /Đã hủy/i,
          /Trả hàng\/Hoàn tiền/i,
          /Tất cả/i,
        ];
        for (const label of groups) {
          const tab = page.getByRole("tab", { name: label }).first();
          await tab.waitFor({ state: "visible", timeout: 8_000 });
          await tab.click();
          await page.waitForTimeout(350);
          const selected = await tab.getAttribute("aria-selected");
          assert(
            selected === "true",
            `Tab ${label} không chuyển aria-selected=true`,
          );
        }
        return "8 nhóm lọc";
      },
    },
    {
      name: "seller:orders-quick-view",
      fn: async () => {
        await gotoPage(page, `${origin}/seller/orders`);
        const firstOrderBtn = page
          .getByRole("button", { name: /^NM-/ })
          .first();
        await firstOrderBtn.waitFor({ state: "visible", timeout: 10_000 });
        const orderCode = (await firstOrderBtn.textContent())?.trim() || "";
        await firstOrderBtn.click();
        const dialog = page.getByRole("dialog").first();
        await dialog.waitFor({ state: "visible", timeout: 8_000 });
        await dialog
          .getByRole("link", { name: /Mở trang chi tiết|Chi tiết/i })
          .first()
          .waitFor({ state: "visible" });
        assert(
          (await dialog.textContent())?.includes(orderCode.slice(0, 12)),
          `Xem nhanh không hiện mã đơn ${orderCode}`,
        );
        await page.keyboard.press("Escape");
        await page.waitForTimeout(300);
        return orderCode;
      },
    },
    {
      name: "seller:order-detail",
      fn: async () => {
        await gotoPage(page, `${origin}/seller/orders`);
        const detailLink = page
          .getByRole("link", { name: /^Chi tiết$/i })
          .first();
        await detailLink.waitFor({ state: "visible", timeout: 10_000 });
        await detailLink.click();
        await page.waitForURL(/\/seller\/orders\/[0-9a-f-]+/i, {
          timeout: 15_000,
        });
        await page
          .getByRole("heading", { level: 1 })
          .first()
          .waitFor({ state: "visible" });
        const bodyText = await page.getByRole("main").textContent();
        assert(
          bodyText && /NM-/.test(bodyText),
          "Trang chi tiết đơn không hiển thị mã đơn NM-",
        );
        return page.url().split("/").pop();
      },
    },
    {
      name: "seller:products-filter-low-stock",
      fn: async () => {
        await gotoPage(page, `${origin}/seller/products`);
        await page
          .getByRole("heading", { level: 1, name: /Sản phẩm/i })
          .waitFor({ state: "visible" });
        const lowStockTab = page
          .getByRole("tab", { name: /Hết \/ Sắp hết|Sắp hết/i })
          .first();
        await lowStockTab.waitFor({ state: "visible", timeout: 8_000 });
        await lowStockTab.click();
        await page.waitForTimeout(450);
        assert(
          (await lowStockTab.getAttribute("aria-selected")) === "true",
          "Tab sắp hết chưa được chọn",
        );

        const allTab = page.getByRole("tab", { name: /Tất cả/i }).first();
        await allTab.click();
        await page.waitForTimeout(350);

        const searchBox = page.getByRole("searchbox", {
          name: /Tìm sản phẩm hoặc mã SKU/i,
        });
        await searchBox.fill("Boxer");
        await page.waitForTimeout(600);
        await page
          .getByRole("row")
          .filter({ hasText: /Boxer/i })
          .or(page.getByRole("button", { name: /Boxer/i }))
          .first()
          .waitFor({ state: "visible", timeout: 8_000 });
        await searchBox.fill("");
        await page.waitForTimeout(300);
        return "lọc sắp hết + tìm Boxer";
      },
    },
    {
      name: "seller:products-edit-stock",
      fn: async () => {
        await gotoPage(page, `${origin}/seller/products`);
        const expandBtn = page
          .getByRole("button", { name: /Sửa tồn kho/i })
          .first();
        await expandBtn.waitFor({ state: "visible", timeout: 10_000 });
        await expandBtn.click();

        const stockInput = page
          .getByRole("spinbutton", { name: /Tồn kho/i })
          .first();
        await stockInput.waitFor({ state: "visible", timeout: 8_000 });
        const originalVal = Number(await stockInput.inputValue());
        assert(
          Number.isFinite(originalVal),
          `Giá trị tồn kho không hợp lệ: ${originalVal}`,
        );
        const nextVal = originalVal + 1;

        const saveBtn = page
          .getByRole("button", { name: /Lưu tồn|^Lưu$/i })
          .first();
        await stockInput.fill(String(nextVal));
        await saveBtn.click();
        await page.waitForTimeout(900);

        // Reload to confirm persistence
        await gotoPage(page, `${origin}/seller/products`);
        await page
          .getByRole("button", { name: /Sửa tồn kho/i })
          .first()
          .click();
        const reloadedInput = page
          .getByRole("spinbutton", { name: /Tồn kho/i })
          .first();
        await reloadedInput.waitFor({ state: "visible", timeout: 8_000 });
        const afterSave = Number(await reloadedInput.inputValue());
        assert(
          afterSave === nextVal,
          `Tồn kho sau reload là ${afterSave}, mong đợi ${nextVal}`,
        );

        // Restore original stock value
        await reloadedInput.fill(String(originalVal));
        await page
          .getByRole("button", { name: /Lưu tồn|^Lưu$/i })
          .first()
          .click();
        await page.waitForTimeout(900);
        const restored = Number(await reloadedInput.inputValue());
        assert(restored === originalVal, `Chưa trả tồn kho về ${originalVal}`);
        return `${originalVal} -> ${nextVal} -> ${originalVal}`;
      },
    },
    {
      name: "seller:forms-ask-before-leaving",
      fn: async () => {
        for (const list of [
          "/seller/products",
          "/seller/products/collections",
          "/seller/site/pages",
        ]) {
          await gotoPage(page, `${origin}${list}/new`);
          const title = page.locator("main input[type=text]").first();
          const ask = page.getByRole("alertdialog", { name: "Bỏ thay đổi?" });
          await title.fill("QA-S9 nháp");
          await page
            .getByRole("region", { name: "Thanh lưu thay đổi" })
            .getByRole("button", { name: "Hủy" })
            .click();
          await ask.getByRole("button", { name: "Tiếp tục chỉnh sửa" }).click();
          assert(
            (await title.inputValue()) === "QA-S9 nháp",
            `«Hủy» trên thanh lưu làm mất dữ liệu ở ${list}/new`,
          );
          await page.getByRole("link", { name: "Quay lại", exact: true }).click();
          await ask.getByRole("button", { name: "Bỏ thay đổi" }).click();
          await page.waitForURL(`${origin}${list}`);
        }
        return "3 biểu mẫu đều hỏi trước khi bỏ dữ liệu";
      },
    },
    {
      name: "seller:products-create-draft",
      fn: async () => {
        await cleanupQaProducts(page, origin);
        await gotoPage(page, `${origin}/seller/products/new`);
        await page
          .getByRole("heading", { level: 1, name: /Thêm sản phẩm/i })
          .waitFor({ state: "visible" });

        const seoScore = page.getByText(/^\d{1,3}\/100$/);
        await seoScore.waitFor({ state: "visible", timeout: 10_000 });
        const seoBefore = parseInt(await seoScore.textContent(), 10);

        await page.getByLabel(/Tên sản phẩm/i).fill(QA_PRODUCT_NAME);
        const catCombo = page.getByRole("combobox", {
          name: "Danh mục",
          exact: true,
        });
        await catCombo.scrollIntoViewIfNeeded();
        await catCombo.click();
        const catListbox = page.getByRole("listbox", { name: "Danh mục" });
        const firstEnabledOpt = catListbox
          .getByRole("option", { disabled: false })
          .first();
        await firstEnabledOpt.waitFor({ state: "visible", timeout: 5_000 });
        const firstCatText = (
          (await firstEnabledOpt.textContent()) || ""
        ).trim();
        const firstCatQuery = firstCatText
          .replace(/\s*\(Hoa hồng[\s\S]*$/i, "")
          .trim();
        if (firstCatQuery) {
          await page
            .getByRole("combobox", { name: "Tìm danh mục" })
            .fill(firstCatQuery);
        }
        await catListbox
          .getByRole("option", { disabled: false })
          .first()
          .click();
        await page
          .getByRole("textbox", { name: /Mô tả/i })
          .first()
          .fill(
            "Sản phẩm kiểm thử tự động QA-S9 cho bộ kiểm chức năng giao diện.",
          );
        const galleryBtn = page
          .getByRole("button", { name: /Dùng ảnh mẫu/i })
          .first();
        if (await galleryBtn.isVisible().catch(() => false)) {
          await galleryBtn.click();
          const sampleBtn = page
            .getByRole("button", { name: /Thêm Mẫu minh họa 1/i })
            .first();
          await sampleBtn.waitFor({ state: "visible", timeout: 5_000 });
          await sampleBtn.click();
        }
        const skuRow = page
          .getByRole("row")
          .filter({ has: page.getByRole("textbox", { name: /^Mã SKU/i }) })
          .first();
        await skuRow.waitFor({ state: "visible", timeout: 8_000 });
        await skuRow
          .getByRole("spinbutton", { name: /^Đơn giá/i })
          .fill("199000");
        await skuRow.getByRole("spinbutton", { name: /^Tồn kho/i }).fill("10");
        await skuRow
          .getByRole("spinbutton", { name: /^Khối lượng/i })
          .fill("250");

        // The SEO card scores the form while the seller types. No AI call here.
        await page
          .getByRole("button", { name: "Viết lại tên và mô tả bằng AI" })
          .waitFor({ state: "visible", timeout: 5_000 });
        const seoAfter = parseInt(await seoScore.textContent(), 10);
        assert(
          seoAfter > seoBefore,
          `Điểm SEO không tăng sau khi nhập sản phẩm: ${seoBefore} → ${seoAfter}`,
        );

        const submitBtn = page
          .getByRole("button", {
            name: /Đăng bán sản phẩm|Lưu nháp|Tạo sản phẩm/i,
          })
          .first();
        await submitBtn.click();
        await page.waitForURL(/\/seller\/products(?:$|\?|\/(?!new))/, {
          timeout: 20_000,
        });
        await page.waitForTimeout(600);

        // Verify created product is visible on list, then clean up via UI delete
        await gotoPage(page, `${origin}/seller/products`);
        const searchBox = page.getByRole("searchbox", {
          name: /Tìm sản phẩm hoặc mã SKU/i,
        });
        await searchBox.fill(QA_PRODUCT_NAME);
        await page.waitForTimeout(700);
        await page
          .getByText(QA_PRODUCT_NAME)
          .first()
          .waitFor({ state: "visible", timeout: 10_000 });

        await cleanupQaProducts(page, origin);
        return `Điểm SEO ${seoBefore} → ${seoAfter}, tạo + xác nhận + dọn sạch`;
      },
    },
    {
      name: "seller:promotions-tabs",
      fn: async () => {
        await gotoPage(page, `${origin}/seller/promotions`);
        await page
          .getByRole("heading", { level: 1, name: /Khuyến mãi/i })
          .waitFor({ state: "visible" });
        for (const label of [
          /Mã giảm giá/i,
          /Chương trình giảm giá/i,
          /Flash Sale/i,
        ]) {
          const tab = page.getByRole("tab", { name: label }).first();
          await tab.waitFor({ state: "visible", timeout: 8_000 });
          await tab.click();
          await page.waitForTimeout(300);
          assert(
            (await tab.getAttribute("aria-selected")) === "true",
            `Tab ${label} chưa kích hoạt`,
          );
        }
        return "3 tab khuyến mãi";
      },
    },
    {
      name: "seller:finance-ledger",
      fn: async () => {
        await gotoPage(page, `${origin}/seller/finance`);
        await page
          .getByRole("heading", { level: 1, name: /Tài chính/i })
          .waitFor({ state: "visible" });
        const ledgerTab = page.getByRole("tab", { name: /Sổ cái/i }).first();
        if (await ledgerTab.isVisible().catch(() => false)) {
          await ledgerTab.click();
          await page.waitForTimeout(300);
        }
        await page
          .getByText(/Sổ cái/i)
          .first()
          .waitFor({ state: "visible", timeout: 8_000 });
        const pendingBtn = page
          .getByRole("button", { name: /Đang tạm giữ/i })
          .first();
        if (await pendingBtn.isVisible().catch(() => false)) {
          await pendingBtn.click();
          await page.waitForTimeout(300);
          await page
            .getByRole("button", { name: /^Tất cả$/i })
            .first()
            .click();
        }
        return "sổ cái + lọc tài khoản";
      },
    },
    {
      name: "seller:interaction-tabs",
      fn: async () => {
        await gotoPage(page, `${origin}/seller/engagement`);
        await page
          .getByRole("heading", { level: 1, name: /^Đánh giá$/i })
          .waitFor({ state: "visible" });
        const notifTab = page.getByRole("tab", { name: /Thông báo/i }).first();
        await notifTab.waitFor({ state: "visible", timeout: 8_000 });
        await notifTab.click();
        await page.waitForTimeout(400);
        assert(
          (await notifTab.getAttribute("aria-selected")) === "true",
          "Tab Thông báo chưa chọn",
        );

        const reviewTab = page.getByRole("tab", { name: /Đánh giá/i }).first();
        await reviewTab.click();
        await page.waitForTimeout(400);
        assert(
          (await reviewTab.getAttribute("aria-selected")) === "true",
          "Tab Đánh giá chưa chọn",
        );
        return "Đánh giá <-> Thông báo";
      },
    },
    {
      name: "seller:site-studio-tabs",
      fn: async () => {
        await gotoPage(page, `${origin}/seller/site`);
        await page
          .getByRole("heading", { level: 1, name: /Thiết kế website/i })
          .waitFor({ state: "visible" });
        const candidateTabs = [
          /Giao diện & Bố cục|Giao diện/i,
          /Khối & thành phần|Bố cục|Nội dung/i,
          /Phiên bản/i,
          /Thư viện mẫu|Mẫu/i,
        ];
        let switched = 0;
        for (const label of candidateTabs) {
          const tab = page.getByRole("tab", { name: label }).first();
          if (await tab.isVisible().catch(() => false)) {
            await tab.click();
            await page.waitForTimeout(300);
            switched++;
          }
        }
        assert(switched >= 2, `Chỉ đổi được ${switched} tab trong Site Studio`);
        return `đổi ${switched} chế độ, không lưu`;
      },
    },
    {
      name: "seller:site-editor-leave-guard",
      fn: async () => {
        await gotoPage(page, `${origin}/seller/site?tab=customize`);
        const taglineInput = page.getByLabel(/Khẩu hiệu ngắn/i);
        await taglineInput.waitFor({ state: "visible", timeout: 15_000 });
        const originalTagline = await taglineInput.inputValue();
        const suffix = " (thử chưa lưu)";
        const editedTagline =
          originalTagline.length + suffix.length <= 160
            ? `${originalTagline}${suffix}`
            : `${originalTagline.slice(0, 160 - suffix.length)}${suffix}`;

        const overviewLink = page
          .getByRole("navigation", { name: "Điều hướng chính" })
          .getByRole("link", { name: /^Tổng quan$/i })
          .first();
        const alertDialog = page.getByRole("alertdialog").first();

        let restored = false;
        try {
          await taglineInput.fill(editedTagline);
          await page.waitForTimeout(500);

          await overviewLink.waitFor({ state: "visible", timeout: 10_000 });
          await overviewLink.click();

          await alertDialog.waitFor({ state: "visible", timeout: 8_000 });
          await alertDialog
            .getByRole("heading", { name: /Có thay đổi chưa lưu/i })
            .waitFor({ state: "visible", timeout: 5_000 });

          await alertDialog.getByRole("button", { name: /^Ở lại$/i }).click();
          await alertDialog.waitFor({ state: "hidden", timeout: 5_000 });

          assert(
            page.url().includes("/seller/site"),
            `URL không còn chứa /seller/site sau khi bấm Ở lại: ${page.url()}`,
          );
          const taglineAfterStay = await taglineInput.inputValue();
          assert(
            taglineAfterStay === editedTagline,
            `Khẩu hiệu ngắn sau khi bấm Ở lại là "${taglineAfterStay}", mong đợi "${editedTagline}"`,
          );

          await taglineInput.fill(originalTagline);
          restored = true;
          await page.waitForTimeout(500);

          await overviewLink.click();
          await page.waitForURL(
            (url) =>
              url.pathname.replace(/\/+$/, "") === "/seller" &&
              !url.href.includes("/seller/site"),
            { timeout: 15_000 },
          );
          assert(
            !(await alertDialog.isVisible().catch(() => false)),
            "Không có thay đổi nhưng hộp cảnh báo chưa lưu vẫn hiện",
          );
        } finally {
          if (!restored) {
            const stayBtn = alertDialog
              .getByRole("button", { name: /^Ở lại$/i })
              .first();
            if (await stayBtn.isVisible().catch(() => false)) {
              await stayBtn.click().catch(() => {});
            }
            if (await taglineInput.isVisible().catch(() => false)) {
              await taglineInput.fill(originalTagline).catch(() => {});
            }
          }
        }

        return "hỏi khi chưa lưu, Ở lại giữ thay đổi, sạch thì không hỏi";
      },
    },
    {
      name: "seller:profile",
      fn: async () => {
        await gotoPage(page, `${origin}/seller/profile`);
        await page
          .getByRole("heading", {
            level: 1,
            name: "Cài đặt cửa hàng",
            exact: true,
          })
          .waitFor({ state: "visible" });
        const shipTab = page.getByRole("tab", { name: /Vận chuyển/i }).first();
        if (await shipTab.isVisible().catch(() => false)) {
          await shipTab.click();
          await page.waitForTimeout(300);
        }
        await page
          .getByText(/Vận chuyển|Cửa hàng|Email đăng nhập/i)
          .first()
          .waitFor({ state: "visible" });
        return "mở hồ sơ + tab";
      },
    },
    {
      name: "seller:cmd-k",
      fn: async () => {
        await gotoPage(page, `${origin}/seller`);
        await page
          .getByRole("navigation")
          .first()
          .waitFor({ state: "visible", timeout: 15_000 });
        await page.keyboard.press("Control+k");
        const dialog = page.getByRole("dialog").first();
        await dialog.waitFor({ state: "visible", timeout: 6_000 });
        const cmdInput = dialog
          .getByRole("combobox")
          .or(dialog.getByRole("textbox"))
          .first();
        await cmdInput.waitFor({ state: "visible", timeout: 5_000 });
        await cmdInput.fill("Tài chính");
        await page.waitForTimeout(250);
        const option = dialog
          .getByRole("option", { name: /Tài chính/i })
          .first();
        await option.waitFor({ state: "visible", timeout: 5_000 });
        await option.click();
        await page.waitForURL(/\/seller\/finance/, { timeout: 10_000 });
        const heading = page.getByRole("heading", {
          level: 1,
          name: /Tài chính/i,
        });
        if (!(await heading.isVisible({ timeout: 8_000 }).catch(() => false))) {
          // Transient gateway 429 can render an error StateView without h1; retry once after backoff.
          await page.waitForTimeout(6_000);
          await gotoPage(page, `${origin}/seller/finance`);
        }
        await heading.waitFor({ state: "visible", timeout: 15_000 });
        return "Ctrl+K -> /seller/finance";
      },
    },
  ];

  return { flows, cleanup: () => ctx.close() };
}
