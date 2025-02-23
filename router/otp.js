const nodemailer = require("nodemailer");
const crypto = require("crypto");
const user = require("../database/usermodel");
const express = require("express");
const router = express.Router();
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
require("dotenv").config();

// Set up nodemailer transporter (using Gmail as an example)
const transporter = nodemailer.createTransport({
  service: "gmail",
  secure: true,
  port: 465,
  auth: {
    user: process.env.EMAIL_USER,       // Your email address from .env
    pass: process.env.EMAIL_PASS,       // Your email password or app password from .env
  },
});

// Use a Map to store OTPs along with their expiration timestamps
let otpStorage = new Map();

// Define OTP expiration time (5 minutes in milliseconds)
const OTP_EXPIRATION_TIME = 5 * 60 * 1000;

// Function to periodically clean expired OTPs (runs every 1 minute)
setInterval(() => {
  const now = Date.now();
  for (const [email, { expiresAt }] of otpStorage.entries()) {
    if (expiresAt <= now) {
      otpStorage.delete(email);
    }
  }
}, 60 * 1000);

// Utility function to send OTP email
const sendOtpEmail = async (email, otp) => {
  const mailOptions = {
    from: process.env.EMAIL_USER,
    to: email,
    subject: "Your One-Time Password (OTP) for TaxBuddy",
    text: `Dear User,

Your One-Time Password (OTP) is: ${otp}. Please note that this OTP is valid for the next 5 minutes only.

If you did not request this OTP, please disregard this message.

Thank you for choosing TaxBuddy.
Warm regards,
Team TaxBuddy`,
  };

  return transporter.sendMail(mailOptions);
};

// Route to send OTP for password change
router.post("/send-otpchange", async (req, res) => {
  const { email } = req.body;

  const existingUser = await user.findOne({ email });
  if (!existingUser) {
    return res.status(200).json({ success: false, message: "No such User with this email found" });
  }

  // Generate a random 6-digit OTP and store it with an expiration time
  const otp = crypto.randomInt(100000, 999999).toString();
  otpStorage.set(email, { otp, expiresAt: Date.now() + OTP_EXPIRATION_TIME });

  try {
    await sendOtpEmail(email, otp);
    res.status(200).json({ success: true, message: "OTP sent successfully" });
  } catch (error) {
    console.error("Error sending email:", error);
    res.status(500).json({ success: false, message: "Failed to send email", error });
  }
});

// Route to send OTP for user registration
router.post("/send-otp", async (req, res) => {
  const { email } = req.body;

  const existingUser = await user.findOne({ email });
  if (existingUser) {
    return res.status(200).json({ success: false, message: "The User already exists" });
  }

  // Generate a random 6-digit OTP and store it with an expiration time
  const otp = crypto.randomInt(100000, 999999).toString();
  otpStorage.set(email, { otp, expiresAt: Date.now() + OTP_EXPIRATION_TIME });

  try {
    await sendOtpEmail(email, otp);
    res.status(200).json({ success: true, message: "OTP sent successfully" });
  } catch (error) {
    console.error("Error sending email:", error);
    res.status(500).json({ success: false, message: "Failed to send email", error });
  }
});

// Route to verify OTP and register a new user
router.post("/verify-otp", async (req, res) => {
  const { email, otp, fullname, password, mobile } = req.body;

  const storedOtpData = otpStorage.get(email);
  if (!storedOtpData || storedOtpData.otp !== otp || storedOtpData.expiresAt < Date.now()) {
    return res.status(400).json({ message: "Invalid or expired OTP" });
  }

  // Remove the OTP once verified
  otpStorage.delete(email);

  try {
    // Check if the email or mobile is already used
    const existingUser = await user.findOne({ $or: [{ email }, { mobile }] });
    if (existingUser) {
      return res.status(400).json({ message: "Credentials already used", red: "/auth" });
    }

    // Hash the password and create a new user
    const hashedPassword = await bcrypt.hash(password, 10);
    await user.create({ name: fullname, email, mobile, password: hashedPassword });

    // Generate a JWT token
    const token = jwt.sign(
      { name: fullname, email, mobile },
      process.env.SECRET_KEY,
      { expiresIn: "2h" }
    );

    // Set secure cookies and redirect the user
    return res.status(201)
      .cookie("token", token, { httpOnly: true, secure: true, sameSite: "strict" })
      .cookie("name", fullname)
      .cookie("email", email)
      .cookie("mobile", mobile)
      .redirect("/getstarted");
  } catch (error) {
    console.error("Error during signup:", error);
    return res.status(500).json({ message: "Internal server error" });
  }
});

// Route to verify OTP and change password
router.post("/verify-changepassword", async (req, res) => {
  const { password, otp, email } = req.body;

  if (!password || !otp || !email) {
    return res.status(400).redirect("/auth");
  }

  const storedOtpData = otpStorage.get(email);
  if (!storedOtpData || storedOtpData.otp !== otp || storedOtpData.expiresAt < Date.now()) {
    return res.status(401).json({ message: "Invalid or expired OTP" });
  }

  // Remove the OTP once verified
  otpStorage.delete(email);

  try {
    // Find the user by email
    const existingUser = await user.findOne({ email });
    if (!existingUser) {
      return res.status(404).json({ message: "User not found" });
    }

    // Hash the new password and update it in the database
    const hashedPassword = await bcrypt.hash(password, 10);
    await user.updateOne({ email }, { $set: { password: hashedPassword } });

    return res.status(200).json({ message: "Password updated successfully. Please log in again." });
  } catch (error) {
    console.error("Error updating password:", error);
    return res.status(500).json({ message: "Internal server error" });
  }
});

module.exports = router;
