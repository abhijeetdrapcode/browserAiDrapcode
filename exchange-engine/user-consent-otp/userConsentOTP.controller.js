import {
  generateAndSendUserConsentEmailOtpService,
  verifyUserConsentEmailOTPAndSaveDataService,
  generateAndSendUserContentSmsOtpService,
  verifyUserConsentSmsOTPAndSaveDataService,
  generateUserConsentEmailOtpService,
  generateUserConsentSmsOtpService,
} from './userConsentOTP.service';

export const generateAndSendUserConsentEmailOTP = async (req, res, next) => {
  try {
    const { body, db, projectId, environment, tenant, user, headers, enableAuditTrail } = req;
    const {
      userEmailField,
      emailTemplate,
      collection,
      dataOperationType,
      itemId,
      userItemId,
      emailServicePlugin,
      formData,
    } = body;
    if (!userEmailField) return res.status(400).json({ error: 'User email field is required.' });
    if (!collection) return res.status(400).json({ error: 'Collection is required.' });
    if (!user) return res.status(400).json({ error: 'No Logged in User.' });
    const response = await generateAndSendUserConsentEmailOtpService(
      db,
      projectId,
      enableAuditTrail,
      userEmailField,
      emailTemplate,
      user,
      collection,
      headers,
      environment,
      tenant,
      dataOperationType,
      itemId,
      userItemId,
      emailServicePlugin,
      formData,
    );
    return res.status(response.code).send(response);
  } catch (error) {
    console.error('Error in generateAndSendUserConsentEmailOTP:', error);
    next(error);
  }
};

export const verifyUserConsentEmailOTPAndSaveData = async (req, res, next) => {
  try {
    const { body, db, projectId, headers, user, enableAuditTrail, environment } = req;
    const { otp, emailOtpToken, collection, itemData, itemId } = body;
    const result = await verifyUserConsentEmailOTPAndSaveDataService(
      db,
      projectId,
      environment,
      enableAuditTrail,
      otp,
      emailOtpToken,
      user,
      collection,
      itemData,
      headers,
      itemId,
    );
    return res.status(result.code).send(result);
  } catch (error) {
    console.error('Error during Email OTP verification and Saving Data:', error);
    next(error);
  }
};

export const generateAndSendUserConsentSmsOTP = async (req, res, next) => {
  try {
    const { body, db, projectId, environment, tenant, user, headers, enableAuditTrail } = req;
    const {
      userMobileField,
      smsTemplate,
      collection,
      dataOperationType,
      itemId,
      dltTemplateId = '',
      smsType = '',
      userItemId,
      smsServicePlugin,
      formData,
    } = body;
    if (!userMobileField) return res.status(400).json({ error: 'User mobile field is required.' });
    if (!collection) return res.status(400).json({ error: 'Collection is required.' });
    if (!user) return res.status(400).json({ error: 'No Logged in User.' });
    const response = await generateAndSendUserContentSmsOtpService(
      db,
      projectId,
      enableAuditTrail,
      userMobileField,
      smsTemplate,
      user,
      collection,
      headers,
      environment,
      tenant,
      dataOperationType,
      itemId,
      dltTemplateId,
      smsType,
      userItemId,
      smsServicePlugin,
      formData,
    );
    return res.status(response.code).send(response);
  } catch (error) {
    console.error('Error in generateAndSendUserConsentSmsOTP:', error);
    next(error);
  }
};
export const verifyUserConsentSmsOTPAndSaveData = async (req, res, next) => {
  try {
    const { body, db, projectId, headers, user, enableAuditTrail, environment } = req;
    const { otp, smsOtpToken, collection, itemData, itemId } = body;
    const result = await verifyUserConsentSmsOTPAndSaveDataService(
      db,
      projectId,
      environment,
      enableAuditTrail,
      otp,
      smsOtpToken,
      user,
      collection,
      itemData,
      headers,
      itemId,
    );
    return res.status(result.code).send(result);
  } catch (error) {
    console.error('Error during SMS OTP verification and Saving Data:', error);
    next(error);
  }
};

export const generateUserConsentEmailOTP = async (req, res, next) => {
  try {
    const { body, db, projectId, environment, user, headers, enableAuditTrail } = req;
    const { collection, dataOperationType, itemId, formData } = body;
    if (!collection) {
      return res.status(400).json({ code: 400, error: 'Collection is required.' });
    }
    const response = await generateUserConsentEmailOtpService(
      db,
      projectId,
      enableAuditTrail,
      user,
      collection,
      headers,
      environment,
      dataOperationType,
      itemId,
      formData,
    );
    return res.status(response.code).send(response);
  } catch (error) {
    console.error('Error in generateUserConsentEmailOTP:', error);
    next(error);
  }
};

export const generateUserConsentSmsOTP = async (req, res, next) => {
  try {
    const { body, db, projectId, environment, user, headers, enableAuditTrail } = req;
    const { collection, dataOperationType, itemId, formData } = body;
    if (!collection) {
      return res.status(400).json({ code: 400, error: 'Collection is required.' });
    }
    const response = await generateUserConsentSmsOtpService(
      db,
      projectId,
      enableAuditTrail,
      user,
      collection,
      headers,
      environment,
      dataOperationType,
      itemId,
      formData,
    );
    return res.status(response.code).send(response);
  } catch (error) {
    console.error('Error in generateUserConsentEmailOTP:', error);
    next(error);
  }
};
