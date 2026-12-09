// ✅ ESM
const verificationCodeTemplate = (code) => `
  <div style="font-family: Arial, Helvetica, sans-serif; background: #f4f7fb; padding: 32px 16px; color: #1f2937;">
    <div style="max-width: 620px; margin: 0 auto; background: #ffffff; border: 1px solid #e5e7eb; border-radius: 18px; overflow: hidden; box-shadow: 0 12px 30px rgba(15, 23, 42, 0.08);">
      <div style="padding: 28px 28px 24px; background: linear-gradient(135deg, #8BCCE6 0%, #F6855C 100%); color: #ffffff; text-align: center;">
        <p style="margin: 0 0 8px; font-size: 12px; letter-spacing: 0.14em; text-transform: uppercase; opacity: 0.92;">Secure Verification</p>
        <h1 style="margin: 0; font-size: 30px; line-height: 1.2; font-weight: 700;">Your OTP Code</h1>
      </div>

      <div style="padding: 28px;">
        <p style="margin: 0 0 14px; font-size: 16px; line-height: 1.7; color: #4b5563;">Hello,</p>
        <p style="margin: 0 0 22px; font-size: 15px; line-height: 1.8; color: #4b5563;">
          Use the verification code below to continue securely with your account.
        </p>

        <div style="margin: 0 0 22px; padding: 22px 18px; border-radius: 16px; background: #f8fbfd; border: 1px solid #dbeaf1; text-align: center;">
          <p style="margin: 0 0 10px; font-size: 12px; font-weight: 700; letter-spacing: 0.12em; text-transform: uppercase; color: #6b7280;">One-Time Password</p>
          <div style="font-size: 34px; line-height: 1; font-weight: 800; letter-spacing: 0.38em; color: #111827; text-indent: 0.38em;">
            ${code}
          </div>
        </div>

        <div style="margin: 0 0 22px; padding: 16px 18px; border-radius: 14px; background: #fff7f2; border: 1px solid #fde3d7;">
          <p style="margin: 0; font-size: 14px; line-height: 1.7; color: #9a3412;">
            This code will expire in 10 minutes. Please do not share it with anyone.
          </p>
        </div>

        <p style="margin: 0; font-size: 14px; line-height: 1.8; color: #6b7280;">
          If you did not request this verification code, you can safely ignore this email.
        </p>
      </div>

      <div style="padding: 18px 28px; border-top: 1px solid #eef2f7; background: #fbfcfe; text-align: center;">
        <p style="margin: 0; font-size: 12px; line-height: 1.7; color: #9ca3af;">
          This is an automated security email. Please do not reply directly to this message.
        </p>
      </div>
    </div>
  </div>
`;

export default verificationCodeTemplate;

// Reply to an inquiry. Since M8 replies come from the Alora team (ownerName is the
// team name). Values are inserted as given: escape user text before calling.
export const getOwnerReplyTemplate = ({ senderName, ownerName, propertyTitle, replyMessage, originalMessage }) => `
  <div style="font-family: Arial, sans-serif; max-width: 600px; margin: auto; border: 1px solid #ddd; padding: 24px; border-radius: 10px; background: #f9f9f9;">
    <h2 style="color: #333;">💬 Reply to your inquiry</h2>
    <p>Hi <strong>${senderName}</strong>,</p>
    <p><strong>${ownerName}</strong> has replied to your inquiry about <strong>${propertyTitle}</strong>.</p>

    <p style="color:#555;"><strong>Their reply:</strong></p>
    <p style="background:#fff; padding:12px; border-left: 4px solid #007BFF; border-radius:4px;">${replyMessage}</p>

    <p style="color:#555; margin-top:16px;"><strong>Your original message:</strong></p>
    <p style="background:#fff; padding:12px; border-left: 4px solid #ccc; border-radius:4px; color:#888;">${originalMessage}</p>

    <p style="color:#aaa; font-size:12px; margin-top:20px;">Thank you for using our platform.</p>
  </div>
`;
