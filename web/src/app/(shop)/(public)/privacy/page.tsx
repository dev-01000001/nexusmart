import type { Metadata } from "next";
import React from "react";
import Link from "next/link";
import {
  PLATFORM_SUPPORT_EMAIL,
  PLATFORM_SUPPORT_MAILTO,
} from "@/features/platform/platformConfig";
import {
  PLATFORM_CONTAINER,
  PLATFORM_LEAD,
  PLATFORM_PAGE_H1,
} from "@/features/platform/platformStyles";

export const metadata: Metadata = {
  title: "Chính sách quyền riêng tư",
  description:
    "NexusMart thu thập dữ liệu nào, dùng vào việc gì, chia sẻ với ai và bạn có những quyền gì đối với dữ liệu của mình.",
};

const LAST_UPDATED = "22/12/2026";

const H2 = "scroll-mt-4 text-xl font-semibold tracking-tight text-foreground";
const BODY = "text-sm leading-relaxed text-muted-foreground md:text-base";
const LIST = `${BODY} list-disc space-y-2 pl-5`;
const LINK = "font-medium text-brand underline-offset-4 hover:underline";

function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-heading`} className="flex flex-col gap-3">
      <h2 id={`${id}-heading`} className={H2}>
        {title}
      </h2>
      {children}
    </section>
  );
}

function SupportEmail() {
  return (
    <a href={PLATFORM_SUPPORT_MAILTO} className={LINK}>
      {PLATFORM_SUPPORT_EMAIL}
    </a>
  );
}

export default function PrivacyPolicyPage() {
  return (
    <div className="w-full bg-background text-foreground">
      <div className={`${PLATFORM_CONTAINER} py-12 md:py-16`}>
        <article className="flex max-w-prose flex-col gap-10">
          <header className="flex flex-col gap-3">
            <h1 className={PLATFORM_PAGE_H1}>Chính sách quyền riêng tư</h1>
            <p className={PLATFORM_LEAD}>
              Chính sách này giải thích NexusMart thu thập dữ liệu nào, dùng vào việc gì, chia sẻ
              với ai và bạn có những quyền gì đối với dữ liệu của mình.
            </p>
            <p className="text-xs text-muted-foreground tabular-nums">
              Cập nhật lần cuối: {LAST_UPDATED}
            </p>
          </header>

          <Section id="pham-vi" title="1. Phạm vi áp dụng">
            <p className={BODY}>
              NexusMart (nexusmartai.store) là nền tảng giúp mỗi thương hiệu vận hành website cửa
              hàng riêng trên tên miền phụ của NexusMart hoặc tên miền riêng. Chính sách này áp dụng
              cho trang nền tảng, Kênh Người Bán và mọi website cửa hàng chạy trên NexusMart. Chính
              sách đổi trả và vận chuyển của từng cửa hàng nằm ở trang Chính sách trên website của
              cửa hàng đó.
            </p>
          </Section>

          <Section id="du-lieu-thu-thap" title="2. Dữ liệu chúng tôi thu thập">
            <ul className={LIST}>
              <li>
                <strong className="text-foreground">Tài khoản:</strong> họ tên, email, số điện
                thoại, ngày sinh và ảnh đại diện nếu bạn cung cấp. Mật khẩu chỉ được lưu ở dạng mã
                hóa một chiều, không ai đọc lại được.
              </li>
              <li>
                <strong className="text-foreground">Đăng nhập bằng Google hoặc Facebook:</strong> mã
                định danh tài khoản, email và họ tên; với Google có thêm trạng thái xác minh email
                (xem mục 4).
              </li>
              <li>
                <strong className="text-foreground">Mua hàng:</strong> địa chỉ, người nhận và số
                điện thoại nhận hàng, giỏ hàng, đơn hàng, phương thức thanh toán đã chọn, yêu cầu
                trả hàng hoàn tiền và đánh giá sản phẩm.
              </li>
              <li>
                <strong className="text-foreground">Trao đổi:</strong> tin nhắn và hình ảnh bạn gửi
                cho cửa hàng, nội dung trò chuyện với Trợ lý AI và yêu cầu hỗ trợ.
              </li>
              <li>
                <strong className="text-foreground">Người bán:</strong> thông tin cửa hàng, địa chỉ
                lấy hàng, họ tên chủ cửa hàng, giấy tờ xác minh và tài khoản ngân hàng nhận tiền.
              </li>
              <li>
                <strong className="text-foreground">Thiết bị và phiên đăng nhập:</strong> trình
                duyệt, địa chỉ IP và thời điểm đăng nhập, để bạn xem và đăng xuất thiết bị từ xa,
                đồng thời bảo vệ tài khoản khỏi đăng nhập trái phép.
              </li>
            </ul>
          </Section>

          <Section id="muc-dich" title="3. Chúng tôi dùng dữ liệu để làm gì">
            <ul className={LIST}>
              <li>Tạo, xác minh và bảo vệ tài khoản của bạn.</li>
              <li>
                Xử lý đơn hàng: chuyển thông tin cho cửa hàng, tính phí vận chuyển, giao hàng, thanh
                toán, đối soát, trả hàng và hoàn tiền.
              </li>
              <li>
                Gửi thông báo về đơn hàng, bảo mật và khuyến mãi theo lựa chọn của bạn trong cài đặt
                thông báo.
              </li>
              <li>Hỗ trợ khách hàng, giải quyết khiếu nại và xử lý nội dung vi phạm.</li>
              <li>Để Trợ lý AI gợi ý sản phẩm và trả lời câu hỏi mua sắm của bạn.</li>
            </ul>
            <p className={BODY}>
              NexusMart không bán dữ liệu cá nhân và không dùng dữ liệu của bạn cho quảng cáo của
              bên thứ ba.
            </p>
          </Section>

          <Section id="dang-nhap-google" title="4. Đăng nhập bằng Google hoặc Facebook">
            <p className={BODY}>
              Khi bạn chọn Đăng nhập bằng Google, NexusMart chỉ xin quyền cơ bản: nhận diện tài
              khoản, địa chỉ email và hồ sơ công khai. Chúng tôi nhận mã định danh tài khoản Google,
              email, trạng thái xác minh email và họ tên. Ảnh đại diện Google không được lưu. Chúng
              tôi không đọc Gmail, danh bạ, Google Drive hay bất kỳ dữ liệu Google nào khác, và
              không bao giờ nhận mật khẩu Google của bạn.
            </p>
            <p className={BODY}>
              Dữ liệu này chỉ dùng để tạo tài khoản NexusMart, hoặc liên kết với tài khoản đã có
              cùng email, và để đăng nhập cho bạn. Email và họ tên trở thành thông tin tài khoản và
              được xử lý như mọi dữ liệu tài khoản khác trong chính sách này. Chúng tôi không chuyển
              dữ liệu nhận từ Google cho nhà quảng cáo hay bên nào khác ngoài các trường hợp ở mục
              5.
            </p>
            <p className={BODY}>
              Bạn có thể gỡ quyền của NexusMart bất kỳ lúc nào tại{" "}
              <a
                href="https://myaccount.google.com/permissions"
                className={LINK}
                target="_blank"
                rel="noopener noreferrer"
              >
                trang quyền truy cập của Tài khoản Google
              </a>
              .
            </p>
            <p className={BODY} id="dang-nhap-facebook">
              Khi bạn chọn Đăng nhập bằng Facebook, NexusMart chỉ xin quyền email và hồ sơ công
              khai. Chúng tôi nhận mã định danh mà Facebook cấp riêng cho NexusMart, họ tên và
              email. Ảnh đại diện Facebook không được lưu. Chúng tôi không đọc bài viết, bạn bè, tin
              nhắn hay dữ liệu Facebook nào khác, và không bao giờ nhận mật khẩu Facebook của bạn.
            </p>
            <p className={BODY}>
              Dữ liệu này chỉ dùng để tạo tài khoản NexusMart và đăng nhập cho bạn. NexusMart không
              tự gộp tài khoản Facebook với tài khoản đã có cùng email: nếu email đã được dùng, hãy
              đăng nhập bằng email hoặc Google. Bạn có thể gỡ NexusMart tại{" "}
              <a
                href="https://www.facebook.com/settings?tab=applications"
                className={LINK}
                target="_blank"
                rel="noopener noreferrer"
              >
                mục Ứng dụng và trang web trong cài đặt Facebook
              </a>
              , rồi yêu cầu xóa dữ liệu như hướng dẫn ở mục 8.
            </p>
          </Section>

          <Section id="chia-se" title="5. Chúng tôi chia sẻ dữ liệu với ai">
            <ul className={LIST}>
              <li>
                <strong className="text-foreground">Cửa hàng bạn đặt hàng:</strong> họ tên, số điện
                thoại, địa chỉ nhận hàng, nội dung đơn hàng và tin nhắn bạn gửi cho cửa hàng. Mỗi
                cửa hàng chỉ thấy đơn hàng và tin nhắn của chính mình.
              </li>
              <li>
                <strong className="text-foreground">Đơn vị vận chuyển:</strong> tên, số điện thoại,
                địa chỉ người nhận và thông tin kiện hàng.
              </li>
              <li>
                <strong className="text-foreground">Đơn vị thanh toán</strong> (VietQR, ZaloPay): số
                tiền, mã đơn hàng và mã giao dịch. NexusMart không thu thập thông tin thẻ.
              </li>
              <li>
                <strong className="text-foreground">Nhà cung cấp dịch vụ vận hành:</strong> Resend
                (gửi email), SpeedSMS (gửi mã xác thực tới số điện thoại của bạn), Cloudflare
                (truyền tải và bảo vệ kết nối), Anthropic (mô hình AI tạo câu trả lời cho Trợ lý AI,
                nhận nội dung bạn hỏi và dữ liệu cần để trả lời, ví dụ thông tin sản phẩm hoặc đơn
                hàng bạn hỏi tới; đồng thời nhận ảnh bạn dùng để tìm sản phẩm để nhận dạng món hàng
                trong ảnh, NexusMart không lưu ảnh này), Google hoặc Meta (khi bạn đăng nhập bằng
                Google hoặc Facebook) và dịch vụ thông báo đẩy của trình duyệt nếu bạn bật thông báo
                đẩy.
              </li>
              <li>Cơ quan nhà nước có thẩm quyền khi có yêu cầu hợp pháp.</li>
            </ul>
          </Section>

          <Section id="cookie" title="6. Cookie và lưu trữ trên trình duyệt">
            <p className={BODY}>
              NexusMart chỉ dùng cookie cần thiết để giữ phiên đăng nhập. Một vài tùy chọn hiển thị
              được lưu ngay trong trình duyệt của bạn. Chúng tôi không dùng cookie quảng cáo hay
              công cụ phân tích của bên thứ ba.
            </p>
          </Section>

          <Section id="bao-mat" title="7. Lưu trữ và bảo mật">
            <p className={BODY}>
              Mọi kết nối tới NexusMart đều được mã hóa (HTTPS). Mật khẩu được mã hóa một chiều; số
              tài khoản ngân hàng của người bán được mã hóa và chỉ hiển thị dạng che. Nhân viên chỉ
              xem được dữ liệu theo đúng vai trò, và thao tác quản trị được ghi nhật ký. Chúng tôi
              giữ dữ liệu trong thời gian tài khoản còn hoạt động và khi cần để hoàn tất đơn hàng,
              đối soát và giải quyết khiếu nại.
            </p>
          </Section>

          <Section id="quyen-cua-ban" title="8. Quyền của bạn">
            <ul className={LIST}>
              <li>
                Xem và sửa hồ sơ, đổi email hoặc số điện thoại (xác minh bằng OTP), đổi mật khẩu tại
                trang Tài khoản trên website cửa hàng.
              </li>
              <li>Xem các thiết bị đang đăng nhập và đăng xuất từ xa.</li>
              <li>
                Bật hoặc tắt từng nhóm thông báo. Thông báo về đơn hàng và bảo mật không tắt hoàn
                toàn được.
              </li>
              <li>
                Yêu cầu bản sao dữ liệu hoặc xóa tài khoản bằng cách gửi email tới <SupportEmail />{" "}
                từ địa chỉ email của tài khoản. Khi xóa tài khoản, dữ liệu cá nhân được xóa hoặc ẩn
                danh, trừ thông tin phải giữ lại cho đơn hàng đã phát sinh, đối soát và nghĩa vụ
                pháp lý.
              </li>
            </ul>
          </Section>

          <Section id="thay-doi" title="9. Thay đổi chính sách">
            <p className={BODY}>
              Khi chính sách thay đổi, chúng tôi cập nhật ngày ở đầu trang này. Thay đổi quan trọng
              sẽ được thông báo trên website.
            </p>
          </Section>

          <Section id="lien-he" title="10. Liên hệ">
            <p className={BODY}>
              Mọi câu hỏi về quyền riêng tư, vui lòng gửi email tới <SupportEmail /> hoặc xem trang{" "}
              <Link href="/help" className={LINK}>
                Trợ giúp
              </Link>
              .
            </p>
          </Section>
        </article>
      </div>
    </div>
  );
}
