import { pluginCode } from 'drapcode-constant';
import { findInstalledPlugin, loadS3PluginConfig } from '../install-plugin/installedPlugin.service';
import { collectionNotFoundMessage, pluginNotInstalledMessage } from '../utils/appUtils';
import { findOneCollectionService } from '../collection/collection.service';
import {
  findItemById,
  findOneItemByQuery,
  list,
  saveBulkDataFromDeveloperAPI,
  saveItem,
  updateCollectionItem,
} from '../item/item.service';
import {
  bankNameToBankCode,
  handleSpinMobileTokenProcess,
  preparePayloadForEStatementAnalysis,
  saveChildCollections,
} from './spinMobile.utils';
import axios from 'axios';
import {
  getReferenceFieldValue,
  preparePluginCredentials,
  sanitizeMongoKeys,
} from '../utils/utils';
import FormData from 'form-data';
import { cryptService } from '../middleware/encryption.middleware';
import { getProjectEncryption } from '../project/project.service';
import { createS3Client } from 'drapcode-utility';
import { privateUrl } from '../upload-api/fileUpload.service';

export const iprsKenyaService = async (
  db,
  projectId,
  enableAuditTrail,
  environment,
  user,
  tenant,
  subTenant,
  headers,
  collection,
  identifierField,
  itemId,
  iprsReferenceField,
) => {
  try {
    const spinMobilePlugin = await findInstalledPlugin(projectId, pluginCode.SPIN_MOBILE);
    if (!spinMobilePlugin) return pluginNotInstalledMessage('Spin Mobile');
    const processedCredentials = preparePluginCredentials(
      spinMobilePlugin.setting,
      environment,
      tenant,
    );
    const iprsKenyaPlugin = await findInstalledPlugin(projectId, pluginCode.IPRS_KENYA);
    if (!iprsKenyaPlugin) return pluginNotInstalledMessage('IPRS - Kenya');
    const { consumerKey, consumerSecret } = processedCredentials;
    const collectionDetails = await findOneCollectionService(projectId, collection);
    if (!collectionDetails) return collectionNotFoundMessage(collection);
    const itemResponse = await findItemById(db, projectId, collectionDetails, itemId, null);
    if (itemResponse.code !== 200) return itemResponse;
    itemResponse.data = await cryptService(
      itemResponse.data,
      projectId,
      collectionDetails,
      true,
      false,
      true,
    );
    const identifier = getReferenceFieldValue(itemResponse.data, identifierField);
    if (!identifier) {
      return { code: 400, message: 'No Id Number found on the specified identifier field' };
    }
    if (!/^\d{7,12}$/.test(identifier)) {
      return {
        code: 400,
        message: `Invalid Identifier: it must be a numeric value between 7 and 12 digits. Provided: ${identifier}`,
      };
    }
    const spinMobileTokenCollection = await findOneCollectionService(
      projectId,
      'spin_mobile_oauth_tokens',
    );
    if (!spinMobileTokenCollection) return collectionNotFoundMessage('Spin Mobile OAUTH Tokens');
    let { data: tokenItem } = await findItemById(db, projectId, spinMobileTokenCollection, null, {
      userId: { $in: [user?.uuid] },
    });
    const now = new Date();
    const isTokenExpired = tokenItem && new Date(tokenItem.expiry_date) <= now;
    if (!tokenItem?.access_token || isTokenExpired) {
      const tokenResponse = await handleSpinMobileTokenProcess(
        db,
        projectId,
        enableAuditTrail,
        user,
        tenant,
        headers,
        environment,
        consumerKey,
        consumerSecret,
        spinMobileTokenCollection,
        isTokenExpired ? tokenItem : null,
      );
      if (![200, 201].includes(tokenResponse.code)) return tokenResponse;
      tokenItem = tokenResponse.token;
    }
    let iprsResponse;
    try {
      iprsResponse = await axios.post(
        'https://api.spinmobile.co/api/analytics/account/iprs',
        { search_type: 'identity', identifier },
        {
          headers: { Authorization: `Bearer ${tokenItem.access_token}` },
          timeout: 55000,
        },
      );
    } catch (error) {
      if (error.code === 'ECONNABORTED') {
        return {
          code: 404,
          message: 'Customer data not found for the provided identifier.',
        };
      }
      return {
        code: error?.response?.status || 500,
        message: error?.response?.data?.message || 'IPRS service call failed',
        error: error.message || error,
        providerError: error?.response?.data || null,
      };
    }
    const providerCode = iprsResponse?.data?.code;
    const providerMessage = iprsResponse?.data?.message;
    const isSuccess = providerCode === '200.001';
    if (!isSuccess) {
      return {
        code: 400,
        message: providerMessage || 'IPRS service returned an error',
        providerCode,
        spinMobileResponse: iprsResponse?.data,
      };
    }
    const iprsKenyaDataCollection = await findOneCollectionService(projectId, 'iprs_kenya_data');
    if (!iprsKenyaDataCollection) return collectionNotFoundMessage('IPRS Kenya Data');
    const iprsItemResponse = await findOneItemByQuery(db, 'iprs_kenya_data', {
      identification_number: iprsResponse?.data?.response?.identification_number,
    });
    let data = '';
    const payload = {
      ...(iprsResponse?.data?.response ?? {}),
      rawResponse: iprsResponse?.data,
      userId: user?.uuid || '',
      tenantId: tenant?.uuid || '',
      subTenantId: subTenant?.uuid || '',
      id_number: iprsResponse?.data?.response?.id || '',
    };
    if (iprsItemResponse) {
      const updateResponse = await updateCollectionItem(
        db,
        projectId,
        environment,
        enableAuditTrail,
        iprsKenyaDataCollection,
        iprsItemResponse?.uuid,
        payload,
      );
      data = updateResponse?.data;
    } else {
      const saveResponse = await saveItem(
        db,
        projectId,
        environment,
        enableAuditTrail,
        iprsKenyaDataCollection,
        payload,
      );
      data = saveResponse?.data;
    }
    if (iprsReferenceField) {
      await updateCollectionItem(
        db,
        projectId,
        environment,
        enableAuditTrail,
        collectionDetails,
        itemId,
        { [iprsReferenceField]: data?.uuid },
      );
    }
    return {
      code: 200,
      message: `IPRS Kenya data fetched successfully for identifier ${identifier}.`,
      spinMobileResponse: iprsResponse?.data,
      data,
    };
  } catch (error) {
    console.error('Error in iprsKenyaService:', error);
    return {
      code: error?.response?.status || 500,
      message: error?.response?.data?.message || 'An unexpected error occurred.',
      error: error?.message || error,
      providerError: error?.response?.data || null,
    };
  }
};

export const metropolCreditReportService = async (
  db,
  projectId,
  enableAuditTrail,
  environment,
  user,
  tenant,
  subTenant,
  headers,
  collection,
  identifierField,
  itemId,
  loanAmountField,
  reportType,
  metropolCreditReportReferenceField,
) => {
  try {
    const spinMobilePlugin = await findInstalledPlugin(projectId, pluginCode.SPIN_MOBILE);
    if (!spinMobilePlugin) return pluginNotInstalledMessage('Spin Mobile');
    const processedCredentials = preparePluginCredentials(
      spinMobilePlugin.setting,
      environment,
      tenant,
    );
    const metropolCreditPlugin = await findInstalledPlugin(
      projectId,
      pluginCode.METROPOL_CREDIT_REPORTS_BUREAU_KENYA,
    );
    if (!metropolCreditPlugin) {
      return pluginNotInstalledMessage('Metropol Credit Reports Bureau - Kenya');
    }
    const { consumerKey, consumerSecret } = processedCredentials;
    const collectionDetails = await findOneCollectionService(projectId, collection);
    if (!collectionDetails) return collectionNotFoundMessage(collection);
    const itemResponse = await findItemById(db, projectId, collectionDetails, itemId, null);
    if (itemResponse.code !== 200) return itemResponse;
    itemResponse.data = await cryptService(
      itemResponse.data,
      projectId,
      collectionDetails,
      true,
      false,
      true,
    );
    const identifier = getReferenceFieldValue(itemResponse?.data, identifierField);
    if (!identifier) {
      return { code: 400, message: 'No Id Number found on the specified identifier field' };
    }
    if (!/^\d{7,12}$/.test(identifier)) {
      return {
        code: 400,
        message: `Invalid Identifier: it must be a numeric value between 7 and 12 digits. Provided: ${identifier}`,
      };
    }
    const loanAmount = getReferenceFieldValue(itemResponse?.data, loanAmountField);
    if (!loanAmount) {
      return { code: 400, message: 'No Loan Amount found on the specified loan amount field' };
    }
    if (!/^\d+$/.test(String(loanAmount))) {
      return { code: 400, message: `Loan Amount must be an integer. You provided: ${loanAmount}` };
    }
    const spinMobileTokenCollection = await findOneCollectionService(
      projectId,
      'spin_mobile_oauth_tokens',
    );
    if (!spinMobileTokenCollection) return collectionNotFoundMessage('Spin Mobile OAUTH Tokens');
    let { data: tokenItem } = await findItemById(db, projectId, spinMobileTokenCollection, null, {
      userId: { $in: [user?.uuid] },
    });
    const now = new Date();
    const isTokenExpired = tokenItem && new Date(tokenItem.expiry_date) <= now;
    if (!tokenItem?.access_token || isTokenExpired) {
      const tokenResponse = await handleSpinMobileTokenProcess(
        db,
        projectId,
        enableAuditTrail,
        user,
        tenant,
        headers,
        environment,
        consumerKey,
        consumerSecret,
        spinMobileTokenCollection,
        isTokenExpired ? tokenItem : null,
      );
      if (![200, 201].includes(tokenResponse.code)) return tokenResponse;
      tokenItem = tokenResponse.token;
    }
    const { data, status } = await axios.post(
      'https://api.spinmobile.co/api/analytics/account/metropol',
      {
        search_type: 'Metropol',
        identity_number: identifier,
        report_type: reportType,
        loan_amount: loanAmount,
      },
      { headers: { Authorization: `Bearer ${tokenItem.access_token}` } },
    );
    const providerCode = data?.code;
    const providerMessage = data?.message;
    if (!providerCode || providerCode !== '200.001') {
      return {
        code: 400,
        message: providerMessage || 'Metropol provider request failed',
        providerCode,
        spinMobileResponse: data,
      };
    }
    if (data?.data?.has_error) {
      return {
        code: 400,
        message:
          data?.data?.api_code_description ||
          'Error occurred while fetching Metropol Credit Report.',
        data: data?.data,
      };
    }
    if (data?.data?.api_code || data?.data?.api_code_description) {
      return {
        code: 404,
        message:
          data?.data?.api_code_description || 'No account information found for this identifier.',
        data: data?.data,
      };
    }
    const metropolCreditReportsCollection = await findOneCollectionService(
      projectId,
      'metropol_credit_reports',
    );
    if (!metropolCreditReportsCollection) {
      return collectionNotFoundMessage('Metropol Credit Reports');
    }
    const reportData = data?.data || {};
    const { account_info, association, ...creditReportPayload } = reportData;
    const payload = {
      ...creditReportPayload,
      rawResponse: data,
      userId: user?.uuid || '',
      tenantId: tenant?.uuid || '',
      subTenantId: subTenant?.uuid || '',
    };
    let response = '';
    const existingReportResponse = await findOneItemByQuery(db, 'metropol_credit_reports', {
      identity_number: payload.identity_number,
    });
    if (existingReportResponse) {
      response = await updateCollectionItem(
        db,
        projectId,
        environment,
        enableAuditTrail,
        metropolCreditReportsCollection,
        existingReportResponse.uuid,
        payload,
      );
    } else {
      response = await saveItem(
        db,
        projectId,
        environment,
        enableAuditTrail,
        metropolCreditReportsCollection,
        payload,
      );
    }
    if (![200, 201].includes(response?.code)) return response;
    if (Array.isArray(account_info) && account_info.length) {
      const metropolAccountInformationCollection = await findOneCollectionService(
        projectId,
        'metropol_account_information',
      );
      const existingAccounts =
        (await list(db, projectId, metropolAccountInformationCollection, null, {
          'creditReport:IN_LIST': [response.data.uuid],
        })) || [];
      const existingAccountKeySet = new Set(
        existingAccounts.map((a) => `${a.account_number}|${a.date_opened}`),
      );
      const newAccounts = account_info.filter(
        (a) => !existingAccountKeySet.has(`${a.account_number}|${a.date_opened}`),
      );
      if (newAccounts.length) {
        const payload = newAccounts.map((account) => ({
          ...account,
          creditReport: response?.data?.uuid,
          userId: user?.uuid || '',
          tenantId: tenant?.uuid || '',
          subTenantId: subTenant?.uuid || '',
        }));
        await saveBulkDataFromDeveloperAPI(
          db,
          projectId,
          environment,
          enableAuditTrail,
          'metropol_account_information',
          payload,
          'string',
          false,
        );
      }
    }
    if (Array.isArray(association) && association.length) {
      const metropolAssociationsCollection = await findOneCollectionService(
        projectId,
        'metropol_associations',
      );
      const existingAssociations =
        (await list(db, projectId, metropolAssociationsCollection, null, {
          'creditReport:IN_LIST': [response.data.uuid],
        })) || [];
      const existingAssociationKeySet = new Set(
        existingAssociations.map((a) => `${a.association_type}|${a.company_number}`),
      );
      const newAssociations = association.filter(
        (a) => !existingAssociationKeySet.has(`${a.association_type}|${a.company_number}`),
      );
      if (newAssociations.length) {
        const payload = newAssociations.map((account) => ({
          ...account,
          creditReport: response?.data?.uuid,
          userId: user?.uuid || '',
          tenantId: tenant?.uuid || '',
          subTenantId: subTenant?.uuid || '',
        }));
        await saveBulkDataFromDeveloperAPI(
          db,
          projectId,
          environment,
          enableAuditTrail,
          'metropol_associations',
          payload,
          'string',
          false,
        );
      }
    }
    if (metropolCreditReportReferenceField && response?.data?.uuid) {
      await updateCollectionItem(
        db,
        projectId,
        environment,
        enableAuditTrail,
        collectionDetails,
        itemId,
        { [metropolCreditReportReferenceField]: response?.data?.uuid },
      );
    }
    return {
      code: status,
      message: `Metropol Credit Report fetched successfully for identifier ${identifier}.`,
      spinMobileResponse: data,
      data: response?.data,
    };
  } catch (error) {
    console.error('Error in metropolCreditReportService:', error);
    return {
      code: error?.response?.status || 500,
      message: error?.response?.data?.message || 'An unexpected error occurred.',
      error: error?.message || error,
      providerError: error?.response?.data || null,
    };
  }
};

export const kraPinCheckerService = async (
  db,
  projectId,
  enableAuditTrail,
  environment,
  user,
  tenant,
  subTenant,
  headers,
  collection,
  identifierField,
  itemId,
  kraReferenceField,
) => {
  try {
    const spinMobilePlugin = await findInstalledPlugin(projectId, pluginCode.SPIN_MOBILE);
    if (!spinMobilePlugin) return pluginNotInstalledMessage('Spin Mobile');
    const processedCredentials = preparePluginCredentials(
      spinMobilePlugin.setting,
      environment,
      tenant,
    );
    const kraPinCheckerPlugin = await findInstalledPlugin(projectId, pluginCode.KRA_PIN_CHECKER);
    if (!kraPinCheckerPlugin) return pluginNotInstalledMessage('KRA PIN Checker');
    const { consumerKey, consumerSecret } = processedCredentials;
    const collectionDetails = await findOneCollectionService(projectId, collection);
    if (!collectionDetails) return collectionNotFoundMessage(collection);
    const itemResponse = await findItemById(db, projectId, collectionDetails, itemId, null);
    if (itemResponse.code !== 200) return itemResponse;
    itemResponse.data = await cryptService(
      itemResponse.data,
      projectId,
      collectionDetails,
      true,
      false,
      true,
    );
    const identifier = getReferenceFieldValue(itemResponse.data, identifierField);
    if (!identifier) {
      return { code: 400, message: 'No KRA PIN found on the specified identifier field' };
    }
    const spinMobileTokenCollection = await findOneCollectionService(
      projectId,
      'spin_mobile_oauth_tokens',
    );
    if (!spinMobileTokenCollection) return collectionNotFoundMessage('Spin Mobile OAUTH Tokens');
    let { data: tokenItem } = await findItemById(db, projectId, spinMobileTokenCollection, null, {
      userId: { $in: [user?.uuid] },
    });
    const now = new Date();
    const isTokenExpired = tokenItem && new Date(tokenItem.expiry_date) <= now;
    if (!tokenItem?.access_token || isTokenExpired) {
      const tokenResponse = await handleSpinMobileTokenProcess(
        db,
        projectId,
        enableAuditTrail,
        user,
        tenant,
        headers,
        environment,
        consumerKey,
        consumerSecret,
        spinMobileTokenCollection,
        isTokenExpired ? tokenItem : null,
      );
      if (![200, 201].includes(tokenResponse.code)) return tokenResponse;
      tokenItem = tokenResponse.token;
    }
    const kraPinCheckerResponse = await axios.post(
      'https://api.spinmobile.co/api/analytics/account/krapincheck',
      { search_type: 'pin', identifier },
      { headers: { Authorization: `Bearer ${tokenItem.access_token}` } },
    );
    const providerCode = kraPinCheckerResponse?.data?.code;
    const providerMessage = kraPinCheckerResponse?.data?.message;
    const responseData = kraPinCheckerResponse?.data?.response_data;
    if (!providerCode || providerCode !== '100.000.000') {
      return {
        code: 400,
        message: providerMessage || 'Spin Mobile request failed',
        providerCode,
        spinMobileResponse: kraPinCheckerResponse?.data,
      };
    }
    if (responseData?.ErrorCode) {
      return {
        code: 400,
        message: responseData?.ErrorMessage || 'Error occurred while checking KRA PIN.',
        providerCode: responseData?.ErrorCode,
        spinMobileResponse: kraPinCheckerResponse?.data,
      };
    }
    if (!responseData || responseData?.ResponseCode !== '23000' || responseData?.Status !== 'OK') {
      return {
        code: 400,
        message: responseData?.Message || 'Invalid KRA PIN or provider returned error',
        providerCode: responseData?.ResponseCode || 'UNKNOWN',
        spinMobileResponse: kraPinCheckerResponse?.data,
      };
    } else {
      const kraPinChecksCollection = await findOneCollectionService(projectId, 'kra_pin_checks');
      if (!kraPinChecksCollection) return collectionNotFoundMessage('KRA PIN Checks');
      const kraPinItemResponse = await findOneItemByQuery(db, 'kra_pin_checks', {
        KRAPIN: kraPinCheckerResponse?.data?.response_data?.PINDATA?.KRAPIN,
      });
      const payload = {
        ...kraPinCheckerResponse?.data?.response_data,
        rawResponse: kraPinCheckerResponse?.data,
        KRAPIN: kraPinCheckerResponse?.data?.response_data?.PINDATA?.KRAPIN || '',
        TypeOfTaxpayer: kraPinCheckerResponse?.data?.response_data?.PINDATA?.TypeOfTaxpayer || '',
        Name: kraPinCheckerResponse?.data?.response_data?.PINDATA?.Name || '',
        StatusOfPIN: kraPinCheckerResponse?.data?.response_data?.PINDATA?.StatusOfPIN || '',
        userId: user?.uuid || '',
        tenantId: tenant?.uuid || '',
        subTenantId: subTenant?.uuid || '',
      };
      let data = '';
      if (kraPinItemResponse) {
        const updateResponse = await updateCollectionItem(
          db,
          projectId,
          environment,
          enableAuditTrail,
          kraPinChecksCollection,
          kraPinItemResponse?.uuid,
          payload,
        );
        data = updateResponse?.data;
      } else {
        const saveResponse = await saveItem(
          db,
          projectId,
          environment,
          enableAuditTrail,
          kraPinChecksCollection,
          payload,
        );
        data = saveResponse?.data;
      }
      if (kraReferenceField && data?.uuid) {
        await updateCollectionItem(
          db,
          projectId,
          environment,
          enableAuditTrail,
          collectionDetails,
          itemId,
          { [kraReferenceField]: data?.uuid },
        );
      }
      return {
        code: kraPinCheckerResponse.status,
        message: `KRA Pin Checked successfully for PIN ${identifier}.`,
        spinMobileResponse: kraPinCheckerResponse.data,
        data,
      };
    }
  } catch (error) {
    console.error('Error in kraPinCheckerService:', error);
    return {
      code: error?.response?.status || 500,
      message: error?.response?.data?.message || 'An unexpected error occurred.',
      error: error?.message || error,
      providerError: error?.response?.data || null,
    };
  }
};

export const eStatementAnalysisService = async (
  db,
  projectId,
  enableAuditTrail,
  environment,
  user,
  tenant,
  subTenant,
  headers,
  collection,
  statementField,
  statementType,
  bankField,
  decrypterField,
  itemId,
  eStatementReferenceField,
) => {
  try {
    const spinMobilePlugin = await findInstalledPlugin(projectId, pluginCode.SPIN_MOBILE);
    if (!spinMobilePlugin) return pluginNotInstalledMessage('Spin Mobile');
    const processedSpinCredentials = preparePluginCredentials(
      spinMobilePlugin.setting,
      environment,
      tenant,
    );
    const { consumerKey, consumerSecret } = processedSpinCredentials;
    const eStatementAnalysisPlugin = await findInstalledPlugin(
      projectId,
      pluginCode.E_STATEMENT_ANALYSIS,
    );
    if (!eStatementAnalysisPlugin) {
      return pluginNotInstalledMessage('Spin Mobile : E-Statement Analysis');
    }
    const processedCredentials = preparePluginCredentials(
      eStatementAnalysisPlugin.setting,
      environment,
      tenant,
    );
    const { organizationCode } = processedCredentials;
    const collectionDetails = await findOneCollectionService(projectId, collection);
    if (!collectionDetails) return collectionNotFoundMessage(collection);
    const itemResponse = await findItemById(db, projectId, collectionDetails, itemId, null);
    if (itemResponse.code !== 200) return itemResponse;
    itemResponse.data = await cryptService(
      itemResponse.data,
      projectId,
      collectionDetails,
      true,
      false,
      true,
    );
    const statementFileObject = getReferenceFieldValue(itemResponse.data, statementField);
    const filesArray = Array.isArray(statementFileObject)
      ? statementFileObject
      : [statementFileObject];
    if (!statementFileObject || !filesArray?.length) {
      return { code: 400, message: 'No File found on the specified statement field' };
    }
    const { key, isEncrypted, originalName, contentType } = filesArray[0];
    if (contentType !== 'application/pdf') {
      return {
        code: 400,
        message: 'Invalid file type. Only PDF files are supported for e-Statement Analysis.',
      };
    }
    const { encryption } = await getProjectEncryption(projectId);
    const { region, accessKeyId, secretAccessKey, bucket } = await loadS3PluginConfig(
      projectId,
      environment,
    );
    const awsConfig = { region, accessKey: accessKeyId, accessSecret: secretAccessKey };
    const s3Client = createS3Client(awsConfig);
    const fileBufferData = await privateUrl(key, isEncrypted, encryption, s3Client, bucket);
    const decrypter = getReferenceFieldValue(itemResponse.data, decrypterField);
    const bankName = getReferenceFieldValue(itemResponse.data, bankField);
    const bankCode = bankName && statementType !== 'mpesa' ? bankNameToBankCode(bankName) : '';
    const spinMobileTokenCollection = await findOneCollectionService(
      projectId,
      'spin_mobile_oauth_tokens',
    );
    if (!spinMobileTokenCollection) return collectionNotFoundMessage('Spin Mobile OAUTH Tokens');
    let { data: tokenItem } = await findItemById(db, projectId, spinMobileTokenCollection, null, {
      userId: { $in: [user?.uuid] },
    });
    const now = new Date();
    const isTokenExpired = tokenItem && new Date(tokenItem.expiry_date) <= now;
    if (!tokenItem?.access_token || isTokenExpired) {
      const tokenResponse = await handleSpinMobileTokenProcess(
        db,
        projectId,
        enableAuditTrail,
        user,
        tenant,
        headers,
        environment,
        consumerKey,
        consumerSecret,
        spinMobileTokenCollection,
        isTokenExpired ? tokenItem : null,
      );
      if (![200, 201].includes(tokenResponse.code)) return tokenResponse;
      tokenItem = tokenResponse.token;
    }
    const form = new FormData();
    form.append('document', fileBufferData, { filename: originalName });
    form.append('document_type', statementType);
    form.append('bank_code', bankCode);
    form.append('organization_code', organizationCode);
    form.append('sender', user?.email || 'Spin_LMS_API');
    form.append('decrypter', decrypter || '');
    form.append('remote_identifier', itemId);
    const uploadResponse = await axios.post(
      'https://api.spinmobile.co/api/analytics/e-statement/upload/',
      form,
      {
        headers: {
          Authorization: `Bearer ${tokenItem.access_token}`,
          ...form.getHeaders(),
        },
      },
    );
    const uploadData = uploadResponse?.data;
    if (uploadData?.code && uploadData?.message && !uploadData?.document_id) {
      return {
        code: 400,
        message: uploadData.message,
        providerErrorCode: uploadData.code,
        providerError: uploadData,
      };
    }
    if (!uploadData?.document_id) {
      return {
        code: 500,
        message: 'Unexpected response from SpinMobile upload API',
        providerResponse: uploadData,
      };
    }
    let analysisResponse;
    try {
      analysisResponse = await axios.post(
        'https://api.spinmobile.co/api/analytics/analysis-query/',
        {
          score_type: statementType,
          unique_id: uploadData.document_id,
        },
        {
          headers: {
            Authorization: `Bearer ${tokenItem.access_token}`,
            'Content-Type': 'application/json',
          },
        },
      );
    } catch (analysisError) {
      return {
        code: analysisError?.response?.status || 500,
        message: analysisError?.response?.data?.message || 'SpinMobile analysis request failed',
        providerError: analysisError?.response?.data || null,
        error: analysisError?.message,
      };
    }
    const analysisData = analysisResponse?.data;
    if (analysisData?.code) {
      return {
        code: 400,
        message: analysisData.message + '. Invalid/Unsupported PDF.',
        providerErrorCode: analysisData.code,
        providerError: analysisData,
      };
    }
    if (!analysisData) {
      return {
        code: 500,
        message: 'Unexpected response from SpinMobile analysis API',
      };
    }
    const eStatementAnalysisCollection = await findOneCollectionService(
      projectId,
      'e_statement_analysis',
    );
    if (!eStatementAnalysisCollection) return collectionNotFoundMessage('E-Statement Analysis');
    const payload = preparePayloadForEStatementAnalysis(analysisData, user, tenant, subTenant);
    const existingAnalysisResponse = await findOneItemByQuery(db, 'e_statement_analysis', {
      file_unique_id: payload.file_unique_id,
    });
    let data;
    if (!existingAnalysisResponse) {
      const saveResponse = await saveItem(
        db,
        projectId,
        environment,
        enableAuditTrail,
        eStatementAnalysisCollection,
        payload,
      );
      data = saveResponse?.data;
      const sanitizedStatement = sanitizeMongoKeys(analysisData);
      const body = sanitizedStatement?.json_data?.last_data?.body;
      const parentUuid = data?.uuid || '';
      await saveChildCollections(
        db,
        projectId,
        environment,
        enableAuditTrail,
        body,
        parentUuid,
        user,
        tenant,
        subTenant,
      );
    } else {
      const updateResponse = await updateCollectionItem(
        db,
        projectId,
        environment,
        enableAuditTrail,
        eStatementAnalysisCollection,
        existingAnalysisResponse?.uuid,
        payload,
      );
      data = updateResponse?.data;
    }
    if (eStatementReferenceField && data?.uuid) {
      await updateCollectionItem(
        db,
        projectId,
        environment,
        enableAuditTrail,
        collectionDetails,
        itemId,
        { [eStatementReferenceField]: data?.uuid },
      );
    }
    return {
      code: 200,
      message: 'E-Statement analysis done successfully.',
      spinMobileResponse: analysisData,
      data,
    };
  } catch (error) {
    console.error('Error in eStatementAnalysisService:', error);
    return {
      code: error?.response?.status || 500,
      message: error?.response?.data?.message || 'An unexpected error occurred.',
      error: error?.message || error,
      providerError: error?.response?.data || null,
    };
  }
};
