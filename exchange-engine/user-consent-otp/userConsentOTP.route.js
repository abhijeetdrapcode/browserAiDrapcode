import express from 'express';
import {
  generateAndSendUserConsentEmailOTP,
  verifyUserConsentEmailOTPAndSaveData,
  generateAndSendUserConsentSmsOTP,
  verifyUserConsentSmsOTPAndSaveData,
  generateUserConsentEmailOTP,
  generateUserConsentSmsOTP,
} from './userConsentOTP.controller';

const userConsentOTPRouter = express.Router();

userConsentOTPRouter.post('/send-consent-email-otp', generateAndSendUserConsentEmailOTP);
userConsentOTPRouter.post('/verify-consent-email-otp', verifyUserConsentEmailOTPAndSaveData);
userConsentOTPRouter.post('/send-consent-sms-otp', generateAndSendUserConsentSmsOTP);
userConsentOTPRouter.post('/verify-consent-sms-otp', verifyUserConsentSmsOTPAndSaveData);
userConsentOTPRouter.post('/generate-consent-email-otp', generateUserConsentEmailOTP);
userConsentOTPRouter.post('/generate-consent-sms-otp', generateUserConsentSmsOTP);

export default userConsentOTPRouter;
