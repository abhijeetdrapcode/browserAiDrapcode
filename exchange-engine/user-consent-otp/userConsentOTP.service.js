import { replaceValueFromSource, validateEmail } from 'drapcode-utility';
import { pluginCode } from 'drapcode-constant';
import {
  findInstalledPlugin,
  loadSESPluginConfig,
} from '../install-plugin/installedPlugin.service';
import { v4 as uuidv4 } from 'uuid';
import {
  findItemById,
  findOneItemByQuery,
  removeItemById,
  saveItem,
  updateItemById,
} from '../item/item.service';
import { findTemplate } from '../email-template/template.service';
import {
  handleEmailActivityTrackers,
  replaceFieldsIntoTemplate,
  sendEmailUsingResend,
  sendEmailUsingSendGrid,
  sendEmailUsingSes,
} from '../email/email.service';
import { findOneCollectionService, userCollectionService } from '../collection/collection.service';
import { sendSmsByProvider } from '../sms/sms.service';
import { getProjectEncryption } from '../project/project.service';
import { collectionNotFoundMessage, pluginNotInstalledMessage } from '../utils/appUtils';
import voca from 'voca';
import { cryptService } from '../middleware/encryption.middleware';
import { preparePluginCredentials } from '../utils/utils';
import { handleSmsActivityTrackers, validatePhoneNumber } from '../sms/sms.utils';
const Chance = require('chance');
const chance = new Chance();

export const generateAndSendUserConsentEmailOtpService = async (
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
) => {
  try {
    const emailOtpConsentValidatorPlugin = await findInstalledPlugin(
      projectId,
      pluginCode.EMAIL_OTP_CONSENT_VALIDATOR,
    );
    if (!emailOtpConsentValidatorPlugin) {
      return pluginNotInstalledMessage('Email OTP Consent');
    }
    let userData = user;
    const userCollection = await userCollectionService(projectId);
    if (userItemId && userItemId !== user?.uuid) {
      const itemResponse = await findItemById(db, projectId, userCollection, userItemId);
      if (itemResponse.code !== 200) return itemResponse;
      userData = itemResponse.data;
    }
    let email = userData[userEmailField];
    if (!email) return { code: 400, message: `No email found in ${userEmailField} field.` };
    if (!validateEmail(email)) {
      return { code: 400, message: `${email} is not a valid email address.` };
    }
    if (collection === 'user' && userItemId) {
      itemId = userItemId;
    }
    const { templateResponse, templateCollection, code, message, data } =
      await handleConsentOTPGeneration(
        db,
        projectId,
        environment,
        enableAuditTrail,
        user,
        headers,
        collection,
        emailOtpConsentValidatorPlugin,
        dataOperationType,
        emailTemplate,
        itemId,
        'email',
        formData,
      );
    if (code !== 200) return { code, message };
    const emailSubject = replaceFieldsIntoTemplate(
      templateResponse.subject,
      data,
      user,
      environment,
      templateCollection,
      userCollection,
      {},
      {},
      tenant,
    );
    const emailBody = replaceFieldsIntoTemplate(
      templateResponse.content,
      data,
      user,
      environment,
      templateCollection,
      userCollection,
      {},
      {},
      tenant,
    );
    const { encryption } = await getProjectEncryption(projectId);
    let sendEmailResponse;
    let trackerCollectionName;
    let messages = [];
    if (emailServicePlugin === 'SENDGRID') {
      trackerCollectionName = 'sendgrid_activity_tracker';
      const sendGridPlugin = await findInstalledPlugin(projectId, pluginCode.SENDGRID);
      if (!sendGridPlugin) return pluginNotInstalledMessage('SendGrid');
      const { apiKey, from_email, from_name, reply_to } = sendGridPlugin.setting;
      sendEmailResponse = await sendEmailUsingSendGrid(
        replaceValueFromSource(apiKey, environment, tenant),
        email,
        emailSubject,
        emailBody,
        replaceValueFromSource(from_email, environment, tenant),
        replaceValueFromSource(from_name, environment, tenant),
        replaceValueFromSource(reply_to, environment, tenant),
        null,
        null,
        data[templateResponse.attachmentField] || [],
        projectId,
        environment,
        encryption,
      );
    } else if (emailServicePlugin === 'RESEND') {
      trackerCollectionName = 'resend_activity_tracker';
      const resendPlugin = await findInstalledPlugin(projectId, pluginCode.RESEND);
      if (!resendPlugin) return pluginNotInstalledMessage('Resend');
      const { apiKey, from_email, from_name } = resendPlugin.setting;
      sendEmailResponse = await sendEmailUsingResend(
        projectId,
        environment,
        encryption,
        replaceValueFromSource(apiKey, environment, tenant),
        replaceValueFromSource(from_name, environment, tenant),
        replaceValueFromSource(from_email, environment, tenant),
        email,
        emailSubject,
        emailBody,
        data[templateResponse.attachmentField] || [],
        null,
        null,
      );
    } else {
      trackerCollectionName = 'aws_ses_activity_tracker';
      const { config, fromEmailAndName, replyTo } = await loadSESPluginConfig(
        projectId,
        environment,
        tenant,
      );
      sendEmailResponse = await sendEmailUsingSes(
        config,
        email,
        emailSubject,
        emailBody,
        fromEmailAndName,
        replyTo,
        null,
        null,
        data[templateResponse.attachmentField] || [],
        projectId,
        environment,
        encryption,
      );
    }
    sendEmailResponse.emailOtpToken = data.emailOtpToken;
    messages.push({
      templateId: emailTemplate,
      sender: user,
      itemId,
      sendTo: email,
      ccTo: null,
      bccTo: null,
      emailSubject,
      emailBody,
      status: sendEmailResponse?.status,
      emailServicePlugin,
      error: sendEmailResponse?.error,
    });
    await handleEmailActivityTrackers(
      db,
      projectId,
      enableAuditTrail,
      headers,
      messages,
      user,
      emailSubject,
      emailBody,
      trackerCollectionName,
      environment,
    );
    return sendEmailResponse;
  } catch (error) {
    console.error('Error in generateAndSendUserConsentEmailOtpService:', error);
    return { code: 500, message: 'Internal Server Error', error: error?.message || error };
  }
};

export const verifyUserConsentEmailOTPAndSaveDataService = async (
  db,
  projectId,
  environment,
  enableAuditTrail,
  otp,
  emailOtpToken,
  user,
  collectionName,
  itemData,
  headers,
  itemId,
) => {
  try {
    const collectionData = await findOneCollectionService(projectId, collectionName);
    if (!collectionData) return collectionNotFoundMessage(collectionName);
    let query = { emailOtpToken: emailOtpToken };
    if (!emailOtpToken) {
      query = { [collectionName]: { $in: [itemId] } };
    }
    const consentField = await findOneItemByQuery(db, 'email_consent_otps', query);
    if (!consentField) return { code: 404, message: 'Field not found' };
    const { emailOtp, emailOtpExpiry, uuid } = consentField;
    if (!emailOtp || emailOtp !== otp || Date.now() > emailOtpExpiry) {
      return { code: 400, message: 'Invalid or expired OTP.' };
    }
    const collectionUuid = consentField[collectionName]?.[0];
    if (itemData) {
      itemData = JSON.parse(itemData);
      if (itemData.collection !== collectionName) {
        return { code: 400, message: 'Collection Mismatch' };
      }
    } else {
      itemData = consentField[`${collectionName}DataToBeSaved`];
    }
    itemData.emailConsentBy = user?.userName || '';
    itemData.emailConsentAt = new Date();
    const savedData = await updateItemById(
      db,
      projectId,
      environment,
      enableAuditTrail,
      collectionData,
      collectionUuid,
      itemData,
      user,
      headers,
    );
    await removeItemById(
      db,
      projectId,
      environment,
      enableAuditTrail,
      'email_consent_otps',
      uuid,
      user,
      headers,
    );
    return savedData;
  } catch (error) {
    console.error('Error in verifyUserConsentEmailOTPAndSaveDataService:', error);
    return { code: 500, message: 'Internal Server Error', error: error?.message || error };
  }
};

export const generateAndSendUserContentSmsOtpService = async (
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
) => {
  try {
    const smsOtpConsentValidatorPlugin = await findInstalledPlugin(
      projectId,
      pluginCode.SMS_OTP_CONSENT_VALIDATOR,
    );
    if (!smsOtpConsentValidatorPlugin) {
      return pluginNotInstalledMessage('SMS OTP Consent');
    }
    const smsPlugin = await findInstalledPlugin(projectId, smsServicePlugin);
    if (!smsPlugin) return pluginNotInstalledMessage(smsServicePlugin);
    const processedCredentials = preparePluginCredentials(smsPlugin.setting, environment, tenant);
    let userData = user;
    const userCollection = await userCollectionService(projectId);
    if (userItemId && userItemId !== user?.uuid) {
      const itemResponse = await findItemById(db, projectId, userCollection, userItemId);
      if (itemResponse.code !== 200) return itemResponse;
      userData = itemResponse.data;
    }
    let mobileNumber = userData[userMobileField];
    if (!mobileNumber) {
      return { code: 400, message: `No phone number found in ${userMobileField} field.` };
    }
    mobileNumber = mobileNumber.replace(/\s+/g, '');
    if (!validatePhoneNumber(mobileNumber)) {
      return { code: 400, message: `${mobileNumber} is not a valid phone number.` };
    }
    if (collection === 'user' && userItemId) {
      itemId = userItemId;
    }
    const { templateResponse, templateCollection, code, message, data } =
      await handleConsentOTPGeneration(
        db,
        projectId,
        environment,
        enableAuditTrail,
        user,
        headers,
        collection,
        smsOtpConsentValidatorPlugin,
        dataOperationType,
        smsTemplate,
        itemId,
        'sms',
        formData,
      );
    if (code !== 200) return { code, message };
    const smsBody = replaceFieldsIntoTemplate(
      templateResponse.content,
      data,
      user,
      environment,
      templateCollection,
      userCollection,
      {},
      {},
      tenant,
    );
    if (mobileNumber && !Array.isArray(mobileNumber)) {
      mobileNumber = [mobileNumber];
    }
    const smsResponse = await sendSmsByProvider(
      smsServicePlugin,
      processedCredentials,
      smsBody,
      mobileNumber,
      user,
      dltTemplateId,
      smsType,
    );
    if (smsResponse.code) return smsResponse;
    const { tracker, result } = smsResponse;
    result.templateId = smsTemplate;
    result.smsOtpToken = data.smsOtpToken;
    await handleSmsActivityTrackers(
      db,
      projectId,
      enableAuditTrail,
      headers,
      result,
      user,
      smsBody,
      tracker,
      environment,
    );
    return result;
  } catch (error) {
    console.error('Error in generateAndSendUserContentSmsOtpService:', error);
    return { code: 500, message: 'Internal Server Error', error: error?.message || error };
  }
};

export const verifyUserConsentSmsOTPAndSaveDataService = async (
  db,
  projectId,
  environment,
  enableAuditTrail,
  otp,
  smsOtpToken,
  user,
  collectionName,
  itemData,
  headers,
  itemId,
) => {
  try {
    const collectionData = await findOneCollectionService(projectId, collectionName);
    if (!collectionData) return collectionNotFoundMessage(collectionName);
    let query = { smsOtpToken: smsOtpToken };
    if (!smsOtpToken) {
      query = { [collectionName]: { $in: [itemId] } };
    }
    const consentField = await findOneItemByQuery(db, 'sms_consent_otps', query);
    if (!consentField) return { code: 404, message: 'Field not found' };
    const { smsOtp, smsOtpExpiry, uuid } = consentField;
    if (!smsOtp || smsOtp !== otp || Date.now() > smsOtpExpiry) {
      return { code: 400, message: 'Invalid or expired OTP.' };
    }
    const collectionUuid = consentField[collectionName]?.[0];
    if (itemData) {
      itemData = JSON.parse(itemData);
      if (itemData.collection !== collectionName) {
        return { code: 400, message: 'Collection Mismatch' };
      }
    } else {
      itemData = consentField[`${collectionName}DataToBeSaved`];
    }
    itemData.smsConsentBy = user?.userName || '';
    itemData.smsConsentAt = new Date();
    const savedData = await updateItemById(
      db,
      projectId,
      environment,
      enableAuditTrail,
      collectionData,
      collectionUuid,
      itemData,
      user,
      headers,
    );
    await removeItemById(
      db,
      projectId,
      environment,
      enableAuditTrail,
      'sms_consent_otps',
      uuid,
      user,
      headers,
    );
    return savedData;
  } catch (error) {
    console.error('Error in verifyUserConsentSmsOTPAndSaveDataService:', error);
    return { code: 500, message: 'Internal Server Error', error: error?.message || error };
  }
};
export const handleConsentOTPGeneration = async (
  db,
  projectId,
  environment,
  enableAuditTrail,
  user,
  headers,
  collection,
  otpConsentValidatorPlugin,
  dataOperationType,
  template,
  itemId,
  consentMethod,
  formData,
) => {
  const consentCollection = await findOneCollectionService(projectId, collection);
  if (!consentCollection) return collectionNotFoundMessage(collection);
  const { fields } = consentCollection;
  for (const key in formData) {
    const field = fields.find((f) => f.fieldName === key);
    if (!field || !formData[key]) continue;
    if (field.type === 'email') {
      if (!validateEmail(formData[key])) {
        return {
          code: '400',
          message: `${formData[key]} is not a valid email address.`,
        };
      }
    }
    if (field.type === 'tel') {
      if (!validatePhoneNumber(formData[key])) {
        return {
          code: '400',
          message: `${formData[key]} is not a valid phone number.`,
        };
      }
    }
  }
  const { otpLength, otpExpiryTime } = otpConsentValidatorPlugin.setting;
  const otp = chance.string({ length: otpLength, pool: '0123456789' });
  const otpExpiry = Date.now() + otpExpiryTime * 1000;
  const otpToken = uuidv4();
  let itemData;
  if (consentMethod === 'email') {
    itemData = { emailConsentBy: '', emailConsentAt: '' };
  } else {
    itemData = { smsConsentBy: '', smsConsentAt: '' };
  }
  let response;
  if (dataOperationType === 'update') {
    response = await updateItemById(
      db,
      projectId,
      environment,
      enableAuditTrail,
      consentCollection,
      itemId,
      itemData,
      user,
      headers,
    );
  } else {
    response = await saveItem(
      db,
      projectId,
      environment,
      enableAuditTrail,
      consentCollection,
      itemData,
      null,
      user,
    );
  }
  if (![200, 201].includes(response.code)) {
    return { code: 500, message: 'Failed to add field with OTP.' };
  }
  const otpCollection = await findOneCollectionService(projectId, `${consentMethod}_consent_otps`);
  if (!otpCollection)
    return collectionNotFoundMessage(`${voca.titleCase(consentMethod)} Consent OTPs`);
  const { data: existingOTP } = await findItemById(db, projectId, otpCollection, null, {
    [consentCollection.collectionName]: { $in: [response.data.uuid] },
  });
  let otpItemData;
  if (consentMethod === 'email') {
    otpItemData = {
      emailOtp: otp,
      emailOtpExpiry: otpExpiry,
      emailOtpToken: otpToken,
      [consentCollection.collectionName]: response.data.uuid,
      [`${consentCollection.collectionName}DataToBeSaved`]: formData,
    };
  } else {
    otpItemData = {
      smsOtp: otp,
      smsOtpExpiry: otpExpiry,
      smsOtpToken: otpToken,
      [consentCollection.collectionName]: response.data.uuid,
      [`${consentCollection.collectionName}DataToBeSaved`]: formData,
    };
  }
  let result;
  if (existingOTP) {
    result = await updateItemById(
      db,
      projectId,
      environment,
      enableAuditTrail,
      otpCollection,
      existingOTP.uuid,
      otpItemData,
      user,
      headers,
    );
  } else {
    result = await saveItem(
      db,
      projectId,
      environment,
      enableAuditTrail,
      otpCollection,
      otpItemData,
      null,
      user,
      headers,
    );
  }
  if (![200, 201].includes(result.code)) {
    return { code: 500, message: 'Failed to update user with OTP.' };
  }
  let templateResponse;
  let templateCollection;
  if (template) {
    templateResponse = await findTemplate(projectId, template);
    if (!templateResponse) {
      return { code: 404, message: `Template with ID ${template} not found.` };
    }
    if (templateResponse.collectionId !== otpCollection.collectionName) {
      return {
        code: 400,
        message: `Template Collection should be ${voca.titleCase(
          consentMethod,
        )} Consent OTPs Collection only.`,
      };
    }
    templateCollection = otpCollection;
  }
  let { data } = await findItemById(db, projectId, otpCollection, result.data.uuid);
  data = await cryptService(data, projectId, otpCollection, true, false, true);
  return {
    code: 200,
    message: 'Processing Successful',
    response,
    templateResponse,
    data,
    otpToken,
    templateCollection,
  };
};

export const generateUserConsentEmailOtpService = async (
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
) => {
  try {
    const emailOtpConsentValidatorPlugin = await findInstalledPlugin(
      projectId,
      pluginCode.EMAIL_OTP_CONSENT_VALIDATOR,
    );
    if (!emailOtpConsentValidatorPlugin) {
      return pluginNotInstalledMessage('Email OTP Consent');
    }
    if (formData && formData.email) {
      if (!validateEmail(formData.email)) {
        return { code: 400, message: `${formData.email} is not a valid email address.` };
      }
    }
    const { code, message, otpToken, response } = await handleConsentOTPGeneration(
      db,
      projectId,
      environment,
      enableAuditTrail,
      user,
      headers,
      collection,
      emailOtpConsentValidatorPlugin,
      dataOperationType,
      null,
      itemId,
      'email',
      formData,
    );
    return { code, message, emailOtpToken: otpToken, response };
  } catch (error) {
    console.error('Error in generateUserConsentEmailOtpService:', error);
    return { code: 500, message: 'Internal Server Error', error: error?.message || error };
  }
};

export const generateUserConsentSmsOtpService = async (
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
) => {
  try {
    const smsOtpConsentValidatorPlugin = await findInstalledPlugin(
      projectId,
      pluginCode.SMS_OTP_CONSENT_VALIDATOR,
    );
    if (!smsOtpConsentValidatorPlugin) {
      return pluginNotInstalledMessage('SMS OTP Consent');
    }
    if (formData && formData.phone_number) {
      if (!validatePhoneNumber(formData.phone_number)) {
        return { code: 400, message: `${formData.phone_number} is not a valid phone number.` };
      }
    }
    const { code, message, otpToken, response } = await handleConsentOTPGeneration(
      db,
      projectId,
      environment,
      enableAuditTrail,
      user,
      headers,
      collection,
      smsOtpConsentValidatorPlugin,
      dataOperationType,
      null,
      itemId,
      'sms',
      formData,
    );
    return { code, message, smsOtpToken: otpToken, response };
  } catch (error) {
    console.error('Error in generateUserConsentSmsOtpService:', error);
    return { code: 500, message: 'Internal Server Error', error: error?.message || error };
  }
};
