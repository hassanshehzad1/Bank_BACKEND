require("dotenv").config();
const nodemailer = require("nodemailer");

const transporter = nodemailer.createTransport({
  service: "gmail",
  auth: {
    type: "OAuth2",
    user: process.env.EMAIL_USER,
    clientId: process.env.CLIENT_ID,
    clientSecret: process.env.CLIENT_SECRET,
    refreshToken: process.env.REFRESH_TOKEN,
  },
});

// Verify the connection configuration
transporter.verify((error, success) => {
  if (error) {
    console.error("Error connecting to email server:", error);
  } else {
    console.log("Email server is ready to send messages");
  }
});

// Function to send email
const sendEmail = async (to, subject, text, html) => {
  try {
    const info = await transporter.sendMail({
      from: `"Bank Backend" <${process.env.EMAIL_USER}>`, // sender address
      to, // list of receivers
      subject, // Subject line
      text, // plain text body
      html, // html body
    });

    console.log("Message sent: %s", info.messageId);
    console.log("Preview URL: %s", nodemailer.getTestMessageUrl(info));
  } catch (error) {
    console.error("Error sending email:", error);
  }
};

async function sendRegistrationEmail(userEmail, name) {
  const subject = "Welcome to Bank Backend";
  const text = `Hey,${name} thankyou for registering with Bank Backend.
    We are excited to have you on board.\n Best Regards,\n Bank Backend Team 
    `;
  const html = `<p> Hello ${name} </p> <p>Thankyou for registring with Bank Backend. We are excited to have on a board.</p><p>Best Regards, <br/> Bank Backend Team.</p> `;
  await sendEmail(userEmail, subject, text, html);
}

// Send transaction email
async function sendTransactionEmail(
  userEmail,
  name,
  type,
  amount,
  currency,
  transactionId,
  description
) {
  const action  = type === 'DEBIT' ? 'sent' : 'received';
  const color   = type === 'DEBIT' ? '#DC2626' : '#16A34A';
  const subject = 'Transaction Notification — ' + transactionId;

  const text = 'Hello ' + name + ', you have ' + action + ' ' +
    currency + ' ' + amount + '. Transaction ID: ' + transactionId;

  const html = `
    <div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;">
      <div style="background:${color};padding:20px;border-radius:8px 8px 0 0;">
        <h2 style="color:white;margin:0;">
          ${type === 'DEBIT' ? '💸 Money Sent' : '💰 Money Received'}
        </h2>
      </div>
      <div style="background:#f9f9f9;padding:24px;border-radius:0 0 8px 8px;">
        <p>Hello <strong>${name}</strong>,</p>
        <p>You have successfully <strong>${action}</strong>:</p>
        <table style="width:100%;border-collapse:collapse;margin:16px 0;">
          <tr style="background:#fff;">
            <td style="padding:10px;border:1px solid #eee;font-weight:bold;">Amount</td>
            <td style="padding:10px;border:1px solid #eee;">${currency} ${amount}</td>
          </tr>
          <tr style="background:#f4f4f4;">
            <td style="padding:10px;border:1px solid #eee;font-weight:bold;">Transaction ID</td>
            <td style="padding:10px;border:1px solid #eee;">${transactionId}</td>
          </tr>
          <tr style="background:#fff;">
            <td style="padding:10px;border:1px solid #eee;font-weight:bold;">Description</td>
            <td style="padding:10px;border:1px solid #eee;">${description || 'N/A'}</td>
          </tr>
          <tr style="background:#f4f4f4;">
            <td style="padding:10px;border:1px solid #eee;font-weight:bold;">Status</td>
            <td style="padding:10px;border:1px solid #eee;color:${color};">
              <strong>COMPLETED</strong>
            </td>
          </tr>
        </table>
        <p style="color:#666;font-size:12px;">
          If you did not authorize this transaction, 
          contact support immediately.
        </p>
        <p>Best Regards,<br/><strong>BankFlow Pro Team</strong></p>
      </div>
    </div>
  `;

  await sendEmail(userEmail, subject, text, html);
}
// Send trasnaction failure email
async function sendTransactionFailureEmail(userEmail, name, amount, toAccount) {
  const subject = "Transaction Failed";
  const text = `Hello ${name}\n\n Your transaction of ${amount} to account ${toAccount} was Failed \nBest Regards,\nBank Backend Team`;
  const html = `<p>Hello ${name}, \n\n </p> <p>We regret to inform your transaction of ${amount} was Failed \nBest Regards,\nBank Backend Team</p>`;
  await sendEmail(userEmail, subject, text, html);
}
module.exports = { sendRegistrationEmail, sendTransactionEmail };
