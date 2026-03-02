import _, { isEmpty, isNull } from 'lodash';
import jsdom from 'jsdom';
import flatpickr from 'flatpickr';
import {
  loadPage,
  replaceUnderscoreWithSlash,
  replaceSlashWithUnderscore,
  parseValueFromData,
} from 'drapcode-utility';
import {
  EQUALS,
  GREATER_THAN,
  GREATER_THAN_EQUALS_TO,
  IN_LIST,
  IS_BOOLEAN_FALSE,
  IS_BOOLEAN_TRUE,
  IS_NOT_NULL,
  IS_NULL,
  LESS_THAN,
  LESS_THAN_EQUALS_TO,
  NOT_IN_LIST,
  OptionTypeFields,
  falsyValues,
  truthyValues,
  BelongsToReferenceField,
} from 'drapcode-constant';
import { htmlRegex } from '../utils/utils';
import { checkCollectionByName } from '../collection/collection.service';
import { collectionFilterItems } from '../collection-table/collectionTable.service';
import { processItemById } from '../item/item.service';
import { findOneApiService, processExternalAPI } from '../external-api/external-api.service';
import { extractUserSettingFromUserAndTenant } from '../tenant/tenant.service';
import { prepareFunction } from '../utils/appUtils';

const { JSDOM } = jsdom;

export const getPageByUrl = async (projectId, pageSlug) => {
  if (!pageSlug || pageSlug === undefined) {
    pageSlug = 'default';
  }
  return loadPage(projectId, pageSlug);
};

export const jsDomPageContent = async (environment, user, pageContent) => {
  console.log('*************************');
  console.log('==> JSDOMing for a Page Starts...');
  console.log('*************************');

  const jsDom = new JSDOM(pageContent, { includeNodeLocations: true });
  const { window } = jsDom;
  const { document } = window;
  let visibilityElements = document.querySelectorAll('[data-vis-condition]');
  if (visibilityElements && visibilityElements.length) {
    let compVisibilityDataJson = {
      user,
      environment,
    };

    visibilityElements.forEach((visibilityElem) => {
      processComponentVisibilityCondition(visibilityElem, compVisibilityDataJson);
    });
    pageContent = jsDom.serialize();
  }

  console.log('*************************');
  console.log('==> JSDOMing for a Page Ends...');
  console.log('*************************');

  return pageContent;
};

const extractFirstSubTenantIdFromUserAndTenantId = (user, currentTenantId) => {
  if (user && Array.isArray(user.subTenantId)) {
    const matchingSubTenants = user.subTenantId.filter((sub) => sub.tenantId === currentTenantId);
    if (matchingSubTenants.length > 0 && matchingSubTenants[0].uuid) {
      return matchingSubTenants[0].uuid;
    }
  }
  return '';
};

function processComponentVisibilityCondition(visibilityElem, compVisibilityDataJson) {
  const { user, environment, itemData } = compVisibilityDataJson || '';
  let { tenant, userSetting, subTenant } = user || '';
  if (!userSetting) userSetting = extractUserSettingFromUserAndTenant(user, tenant);
  if (!subTenant && tenant)
    subTenant = extractFirstSubTenantIdFromUserAndTenantId(user, tenant.uuid);
  const visConditionJson = parseVisibilityCondition(visibilityElem);
  const visThenCondition = visConditionJson['visThenCondition'];
  const visWhenUserStatus = visConditionJson['visWhenUserStatus'];
  const visWhenCollectionFrom = visConditionJson['visWhenCollectionFrom'];
  const visWhenCollection = visConditionJson['visWhenCollection'];
  const visEnvHide = visConditionJson['visEnvHide'];
  const visThenAddClass = visConditionJson['visThenAddClass'];
  const visThenRemoveClass = visConditionJson['visThenRemoveClass'];
  let componentVisibility = visThenCondition;
  let shouldRenderVisibility = true;
  let compVisExpression = [];

  if (visEnvHide && visEnvHide.length && environment) {
    if (visEnvHide.includes(environment.envType)) {
      componentVisibility = 'HIDE';
      compVisExpression.push(true);
    }
  } else {
    if (visWhenUserStatus) {
      switch (visWhenUserStatus) {
        case 'LOGGED_IN':
          if (!user) {
            compVisExpression.push(false);
          } else {
            compVisExpression.push(true);
          }
          break;
        case 'NOT_LOGGED_IN':
          if (user) {
            compVisExpression.push(false);
          } else {
            compVisExpression.push(true);
          }
          break;
        default:
          break;
      }
    }

    if (visWhenCollectionFrom && visWhenCollection) {
      switch (visWhenCollectionFrom) {
        case 'CURRENT_LOGGEDIN_USER':
          processComponentVisibilityConditionExp(visConditionJson, compVisExpression, user);
          break;
        case 'CURRENT_LOGGEDIN_TENANT':
          processComponentVisibilityConditionExp(visConditionJson, compVisExpression, tenant);
          break;
        case 'PAGE_COLLECTION':
          processComponentVisibilityConditionExp(visConditionJson, compVisExpression, itemData);
          break;
        case 'CURRENT_LOGGEDIN_USER_SETTINGS':
          processComponentVisibilityConditionExp(visConditionJson, compVisExpression, userSetting);
          break;
        case 'CURRENT_LOGGEDIN_SUB_TENANT':
          processComponentVisibilityConditionExp(visConditionJson, compVisExpression, subTenant);
          break;
        default:
          break;
      }
    }
  }

  if (compVisExpression && compVisExpression.length) {
    if (compVisExpression.includes(false)) {
      shouldRenderVisibility = false;
    }
  } else {
    shouldRenderVisibility = false;
  }

  if (shouldRenderVisibility || componentVisibility === 'SHOW') {
    renderComponentVisibility(
      componentVisibility,
      visibilityElem,
      shouldRenderVisibility,
      visWhenCollectionFrom,
      user,
      itemData,
      tenant,
      userSetting,
      subTenant,
      visThenAddClass,
      visThenRemoveClass,
    );
  }
}

function parseVisibilityCondition(element) {
  let conditionString = element.getAttribute('data-vis-condition');
  conditionString = conditionString ? conditionString.replaceAll("'", '"') : '';
  return conditionString ? JSON.parse(conditionString) : '';
}

export const processComponentVisibilityConditionExp = (
  visConditionJson,
  compVisExpression,
  itemData,
) => {
  const visWhenCollectionField = visConditionJson['visWhenCollectionField'];
  const visWhenCollectionFieldType = visConditionJson['visWhenCollectionFieldType'];
  const visWhenCondition = visConditionJson['visWhenCondition'];
  const visWhenCollectionFieldValue = visConditionJson['visWhenCollectionFieldValue'];
  const visWhenCollectionFieldFixedValue = visConditionJson['visWhenCollectionFieldFixedValue'];

  if (visWhenCondition) {
    if (itemData && Object.keys(itemData).length) {
      processVisWhenConditionForItem(
        itemData,
        visWhenCondition,
        visWhenCollectionField,
        visWhenCollectionFieldFixedValue,
        visWhenCollectionFieldValue,
        visWhenCollectionFieldType,
        compVisExpression,
      );
    }
  }
};

function renderComponentVisibility(
  componentVisibility,
  visibilityElem,
  shouldRenderVisibility,
  visWhenCollectionFrom,
  user,
  itemData,
  tenant,
  userSetting,
  subTenant,
  visThenAddClass,
  visThenRemoveClass,
) {
  switch (componentVisibility) {
    case 'SHOW':
      switch (visWhenCollectionFrom) {
        case 'CURRENT_LOGGEDIN_USER':
          if (user && Object.keys(user).length) {
            showOrRemoveVisibilityElem(shouldRenderVisibility, visibilityElem);
          } else {
            visibilityElem.removeAttribute('data-vis-condition');
            visibilityElem.remove();
          }
          break;
        case 'CURRENT_LOGGEDIN_TENANT':
          if (tenant && Object.keys(tenant).length) {
            showOrRemoveVisibilityElem(shouldRenderVisibility, visibilityElem);
          } else {
            visibilityElem.removeAttribute('data-vis-condition');
            visibilityElem.remove();
          }
          break;
        case 'CURRENT_LOGGEDIN_USER_SETTINGS':
          if (userSetting && Object.keys(userSetting).length) {
            showOrRemoveVisibilityElem(shouldRenderVisibility, visibilityElem);
          } else {
            visibilityElem.removeAttribute('data-vis-condition');
            visibilityElem.remove();
          }
          break;
        case 'CURRENT_LOGGEDIN_SUB_TENANT':
          if (subTenant && Object.keys(subTenant).length) {
            showOrRemoveVisibilityElem(shouldRenderVisibility, visibilityElem);
          } else {
            visibilityElem.removeAttribute('data-vis-condition');
            visibilityElem.remove();
          }
          break;
        case 'PAGE_COLLECTION':
          if (itemData && Object.keys(itemData).length) {
            showOrRemoveVisibilityElem(shouldRenderVisibility, visibilityElem);
          }
          break;
        case 'PARENT_CMS_COMPONENT':
        case 'BROWSER_STORAGE':
          break;
        default:
          showOrRemoveVisibilityElem(
            shouldRenderVisibility,
            visibilityElem,
            visThenAddClass,
            visThenRemoveClass,
          );
          break;
      }
      break;
    case 'HIDE':
    case 'DONT_SHOW':
      handleClassChanges(visibilityElem, visThenAddClass, visThenRemoveClass);
      visibilityElem.removeAttribute('data-vis-condition');
      visibilityElem.remove();
      break;
    case 'DISABLED':
    case 'SHOW_DISABLED':
      visibilityElem.classList.add('disabled');
      visibilityElem.setAttribute('disabled', true);
      console.log('🚀 ~ file: page.service.js:1831 ~ visThenAddClass:', visThenAddClass);
      handleClassChanges(visibilityElem, visThenAddClass, visThenRemoveClass);
      visibilityElem.removeAttribute('data-vis-condition');
      break;
    case 'READ_ONLY':
    case 'SHOW_READ_ONLY':
      visibilityElem.setAttribute('readonly', true);
      handleClassChanges(visibilityElem, visThenAddClass, visThenRemoveClass);
      visibilityElem.removeAttribute('data-vis-condition');
      break;
    default:
      handleClassChanges(visibilityElem, visThenAddClass, visThenRemoveClass);
      break;
  }
}

function processVisWhenConditionForItem(
  itemData,
  visWhenCondition,
  visWhenCollectionField,
  visWhenCollectionFieldFixedValue,
  visWhenCollectionFieldValue,
  visWhenCollectionFieldType,
  compVisExpression,
) {
  let result = false;
  const isStaticOrDynamicOptionField =
    visWhenCollectionFieldType && OptionTypeFields.includes(visWhenCollectionFieldType);
  const isNumberField = visWhenCollectionFieldType && visWhenCollectionFieldType === 'number';
  // const isBooleanField = visWhenCollectionFieldType && visWhenCollectionFieldType === 'boolean';
  const leftSideValue =
    visWhenCollectionField && visWhenCollectionField.includes('.')
      ? getReferenceFieldValue(itemData, visWhenCollectionField)
      : _.get(itemData, visWhenCollectionField);
  let rightSideValue = '';

  switch (visWhenCollectionFieldType) {
    case 'number':
      rightSideValue = Number(
        visWhenCollectionFieldFixedValue
          ? visWhenCollectionFieldFixedValue
          : visWhenCollectionFieldValue || 0,
      );
      break;
    default:
      rightSideValue = visWhenCollectionFieldFixedValue
        ? visWhenCollectionFieldFixedValue
        : visWhenCollectionFieldValue || '';
      break;
  }
  switch (visWhenCondition) {
    case EQUALS:
      if (isStaticOrDynamicOptionField && leftSideValue && Array.isArray(leftSideValue)) {
        result = leftSideValue.includes(rightSideValue);
      } else {
        result = leftSideValue && leftSideValue === rightSideValue;
      }
      result = Boolean(result);
      break;
    case 'NOT_EQUALS':
      if (isStaticOrDynamicOptionField && leftSideValue && Array.isArray(leftSideValue)) {
        result = !leftSideValue.includes(rightSideValue);
      } else {
        result = leftSideValue && leftSideValue !== rightSideValue;
      }
      result = Boolean(result);
      break;
    case IN_LIST:
      if (isStaticOrDynamicOptionField && leftSideValue && Array.isArray(leftSideValue)) {
        result = leftSideValue.includes(rightSideValue);
      }
      result = Boolean(result);
      break;
    case NOT_IN_LIST:
      if (isStaticOrDynamicOptionField && leftSideValue && Array.isArray(leftSideValue)) {
        result = !leftSideValue.includes(rightSideValue);
      }
      result = Boolean(result);
      break;
    case IS_NULL:
      if (itemData && Object.keys(itemData).length) {
        // eslint-disable-next-line no-prototype-builtins
        if (itemData.hasOwnProperty(visWhenCollectionField)) {
          if (Array.isArray(leftSideValue)) {
            result = leftSideValue.length === 0;
          } else {
            result =
              typeof leftSideValue === 'undefined' ||
              isNull(leftSideValue) ||
              isEmpty(leftSideValue);
          }
        } else {
          result =
            typeof leftSideValue === 'undefined' || isNull(leftSideValue) || isEmpty(leftSideValue);
        }
      }
      result = Boolean(result);
      break;
    case IS_NOT_NULL:
      if (itemData && Object.keys(itemData).length) {
        if (Array.isArray(leftSideValue)) {
          result = leftSideValue.length > 0;
        } else {
          result = !(
            typeof leftSideValue === 'undefined' ||
            isNull(leftSideValue) ||
            isEmpty(leftSideValue)
          );
        }
      }
      result = Boolean(result);
      break;
    case IS_BOOLEAN_FALSE:
      if (itemData && Object.keys(itemData).length) {
        // eslint-disable-next-line no-prototype-builtins
        if (itemData.hasOwnProperty(visWhenCollectionField)) {
          result = typeof leftSideValue === 'undefined' || falsyValues.includes(leftSideValue);
        } else {
          result = typeof leftSideValue === 'undefined' || falsyValues.includes(leftSideValue);
        }
      }
      result = Boolean(result);
      break;
    case IS_BOOLEAN_TRUE:
      result = truthyValues.includes(leftSideValue);
      result = Boolean(result);
      break;
    case LESS_THAN:
      result =
        !isStaticOrDynamicOptionField &&
        isNumberField &&
        leftSideValue &&
        leftSideValue < rightSideValue;
      result = Boolean(result);
      break;
    case GREATER_THAN:
      result =
        !isStaticOrDynamicOptionField &&
        isNumberField &&
        leftSideValue &&
        leftSideValue > rightSideValue;
      result = Boolean(result);
      break;
    case LESS_THAN_EQUALS_TO:
      result =
        !isStaticOrDynamicOptionField &&
        isNumberField &&
        leftSideValue &&
        leftSideValue <= rightSideValue;
      result = Boolean(result);
      break;
    case GREATER_THAN_EQUALS_TO:
      result =
        !isStaticOrDynamicOptionField &&
        isNumberField &&
        leftSideValue &&
        leftSideValue >= rightSideValue;
      result = Boolean(result);
      break;
    default:
      break;
  }
  compVisExpression.push(result);
}

function showOrRemoveVisibilityElem(
  shouldRenderVisibility,
  visibilityElem,
  visThenAddClass,
  visThenRemoveClass,
) {
  console.log('showOrRemoveVisibilityElem');
  if (shouldRenderVisibility) {
    visibilityElem.classList.remove('d-none');
    visibilityElem.classList.remove('hide');
    visibilityElem.classList.remove('hidden');
    visibilityElem.classList.add('d-block');
    let elementStyleDisplayValue = visibilityElem.style.display;
    visibilityElem.style.display =
      elementStyleDisplayValue && !['none', 'none !important'].includes(elementStyleDisplayValue)
        ? elementStyleDisplayValue
        : 'block';
    visibilityElem.style.visibility = 'visible';
    handleClassChanges(visibilityElem, visThenAddClass, visThenRemoveClass);
    visibilityElem.removeAttribute('data-vis-condition');
  } else {
    visibilityElem.removeAttribute('data-vis-condition');
    visibilityElem.remove();
  }
}

function handleClassChanges(element, classToAdd, classToRemove) {
  // Handle adding classes
  if (classToAdd) {
    const classesToAdd = classToAdd
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean);
    element.classList.add(...classesToAdd);
  }

  // Handle removing classes
  if (classToRemove) {
    const classesToRemove = classToRemove
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean);
    classesToRemove.forEach((className) => {
      if (element.classList.contains(className)) {
        element.classList.remove(className);
      }
    });
  }
}

function getReferenceFieldValue(itemData, fieldName) {
  const fullNameParts = fieldName.split('.');
  if (fullNameParts.length > 1) {
    let referenceField = fullNameParts[0];
    let nestedField = fullNameParts[1];
    if (Array.isArray(itemData[referenceField])) {
      return itemData[referenceField].length > 0 ? itemData[referenceField][0][nestedField] : null;
    } else if (typeof itemData[referenceField] === 'object' && itemData[referenceField] !== null) {
      return itemData[referenceField][nestedField];
    }
  }
  return null;
}

export const addProjectEnvOnPage = (environment, pageContent) => {
  const envType = environment && environment.envType;
  if (!envType || !pageContent.includes('id="project-timezone"')) return pageContent;

  const jsDom = new JSDOM(pageContent, { includeNodeLocations: true });
  const { window } = jsDom;
  const { document } = window;
  const timezoneElem = document.getElementById('project-timezone');
  if (timezoneElem) {
    timezoneElem.setAttribute('data-projectEnv', envType);
  }
  pageContent = jsDom.serialize();

  return pageContent;
};

// JsDOM elements handling of Details Page
export const jsDomDetailPageContent = async (req, res, page, pageContent, s3Url) => {
  const { collectionFrom, collectionId, externalApiId, access } = page;
  const { originalUrl, environment } = req;
  let { user, projectId } = req;
  const envType = environment && environment.envType;
  let collectionItemId = '';

  const jsDom = new JSDOM(pageContent, { includeNodeLocations: true });
  const { window } = jsDom;
  const { document } = window;
  const timezoneElem = document.getElementById('project-timezone');
  if (timezoneElem) {
    timezoneElem.setAttribute('data-projectEnv', envType);
  }
  pageContent = jsDom.serialize();
  if (collectionId || externalApiId) {
    console.log('*************************');
    console.log('==> JSDOMing for Details Page Starts...');
    console.log('*************************');
    console.log(
      `Details Page Collection From: ${collectionFrom}, Collection Id: ${collectionId}, ExternalAPI Id: ${externalApiId}, User:`,
      user,
    );
    switch (collectionFrom) {
      case 'EXTERNAL_API':
        console.log('*************************');
        console.log('==> JSDOMing for External API Page...');
        console.log('*************************');
        // eslint-disable-next-line no-case-declarations
        const externalAPI = await findOneApiService(projectId, externalApiId);
        pageContent = await processForExternalApiPage(
          req,
          res,
          externalAPI,
          page,
          collectionItemId,
          originalUrl,
          collectionId,
          pageContent,
          user,
          s3Url,
        );
        break;
      case 'COLLECTION':
        console.log('*************************');
        console.log('==> JSDOMing for Collection Page...');
        console.log('*************************');
        pageContent = await processForCollectionPage(
          req,
          res,
          collectionFrom,
          originalUrl,
          collectionId,
          collectionItemId,
          pageContent,
          user,
          s3Url,
          access,
        );
        break;
      default:
        break;
    }
    console.log('*************************');
    console.log('==> JSDOMing for Details Page Ends...');
    console.log('*************************');
  }

  return pageContent;
};

const processForExternalApiPage = async (
  req,
  res,
  externalAPI,
  page,
  collectionItemId,
  originalUrl,
  collectionId,
  pageContent,
  user,
  s3Url,
) => {
  let pageExternalApiData = {};

  if (externalAPI) {
    collectionItemId = processPageExternalApiData(
      page,
      externalAPI,
      pageExternalApiData,
      collectionItemId,
      originalUrl,
      collectionId,
    );
    const result = await doProcessExternalAPIResponseData(
      req,
      pageExternalApiData,
      collectionItemId,
      collectionId,
    );
    const { itemData } = result ? result : '';
    pageContent = await jsDomUpdatePageContent(
      req,
      res,
      itemData,
      pageContent,
      collectionId,
      collectionItemId,
      user,
      s3Url,
      true,
    );
  }
  return pageContent;
};

const processForCollectionPage = async (
  req,
  res,
  collectionFrom,
  originalUrl,
  collectionId,
  collectionItemId,
  pageContent,
  user,
  s3Url,
  pageRoles,
) => {
  if (collectionFrom && collectionFrom === 'COLLECTION' && originalUrl.includes(collectionId)) {
    collectionItemId = extractItemIdFromURL(originalUrl, collectionItemId);

    if (collectionItemId) {
      const result = await doProcessForCollectionData(req, collectionItemId, collectionId);
      const { itemData } = result ? result : '';
      if (!pageRoles || !pageRoles.length || !pageRoles.includes('PERMIT_ALL')) {
        const itemHasTenantIds = Array.isArray(itemData?.tenantId) && itemData.tenantId.length > 0;
        if (itemHasTenantIds && !user?.isSuperAdmin) {
          const userHasTenantIds = Array.isArray(user?.tenantId) && user.tenantId.length > 0;
          const userTenantUUIDs = (user?.tenantId || []).map((tenant) =>
            typeof tenant === 'string' ? tenant : tenant?.uuid,
          );
          const itemTenantUUID =
            typeof itemData.tenantId[0] === 'string'
              ? itemData.tenantId[0]
              : itemData.tenantId[0]?.uuid;
          const userIsNotAuthorized = !userTenantUUIDs.includes(itemTenantUUID);
          if (!userHasTenantIds || userIsNotAuthorized) {
            return 'You are not authorized to view this data!';
          }
        }
      }

      pageContent = await jsDomUpdatePageContent(
        req,
        res,
        itemData,
        pageContent,
        collectionId,
        collectionItemId,
        user,
        s3Url,
      );
    }
  }
  return pageContent;
};

const processPageExternalApiData = (
  page,
  externalAPI,
  pageExternalApiData,
  collectionItemId,
  originalUrl,
  collectionId,
) => {
  let externalApiUniqueKey = '';
  let externalApiItemPath = '';
  let externalApiDataFrom = '';
  let externalApiResponseMapping = '';
  let externalApiRequestMapping = '';
  let externalApiId = page.externalApiId;
  const { responseDataMapping, bodyDataFrom, collectionMapping } = externalAPI;
  if (bodyDataFrom && bodyDataFrom === 'NON_PERSISTENT_COLLECTION') {
    externalApiDataFrom = bodyDataFrom;
  }
  const { selectedMapping } = responseDataMapping ? responseDataMapping : '';
  if (selectedMapping) {
    const uniqueItemKey = selectedMapping['_data_source_rest_api_primary_id']
      ? selectedMapping['_data_source_rest_api_primary_id']
      : 'id';
    if (uniqueItemKey) {
      externalApiUniqueKey = uniqueItemKey;
    }
    externalApiResponseMapping = selectedMapping;
  }
  const { itemsPath } = responseDataMapping ? responseDataMapping : '';
  if (itemsPath) {
    externalApiItemPath = itemsPath;
  }

  if (collectionMapping) {
    externalApiRequestMapping = collectionMapping;
  }
  pageExternalApiData['id'] = externalApiId;
  pageExternalApiData['uniqueKey'] = externalApiUniqueKey;
  pageExternalApiData['itemPath'] = externalApiItemPath;
  pageExternalApiData['dataFrom'] = externalApiDataFrom;
  pageExternalApiData['responseMapping'] = externalApiResponseMapping;
  pageExternalApiData['requestMapping'] = externalApiRequestMapping;

  collectionItemId = extractItemIdFromURL(originalUrl, collectionItemId);
  console.log('🚀 ~ file: page.service.js:949 ~ BEFORE collectionItemId:', collectionItemId);
  collectionItemId = replaceUnderscoreWithSlash(collectionItemId);
  console.log('🚀 ~ file: page.service.js:950 ~ AFTER collectionItemId:', collectionItemId);
  //Passing Item Id in External API URL
  if (collectionItemId && externalApiDataFrom === 'NON_PERSISTENT_COLLECTION') {
    pageExternalApiData['externalApiItem'] = {
      id: collectionItemId,
      uniqueKey: externalApiUniqueKey,
      _data_source_rest_api_primary_id: collectionItemId,
      nonPersistentCollectionItemId: collectionItemId,
      pageCollectionName: collectionId,
    };

    if (externalApiRequestMapping && externalApiRequestMapping.length > 0) {
      externalApiRequestMapping.forEach((reqMap) => {
        if (reqMap.value == 'uuid') {
          pageExternalApiData['externalApiItem'][reqMap.key] = collectionItemId;
        }
      });
    }
  }
  return collectionItemId;
};

const doProcessExternalAPIResponseData = async (
  req,
  pageExternalApiData,
  collectionItemId,
  collectionId,
) => {
  const { projectId } = req;
  let itemData = {};
  let result = {};
  const {
    itemPath,
    uniqueKey,
    id: externalApiId,
    responseMapping,
  } = pageExternalApiData ? pageExternalApiData : '';
  let body = { data: pageExternalApiData, externalApiId };
  try {
    let response = await sendDataToExternalAPI(req, body);
    if (response) {
      const isItemPathExist = _.has(response, itemPath);
      const responseData = isItemPathExist ? response[itemPath] : response;
      if (responseData && !Array.isArray(responseData)) {
        let responseDataArr = [];
        responseDataArr.push(responseData);
        console.log('🚀 ~ file: page.service.js:639 ~ uniqueKey:', uniqueKey);
        console.log('🚀 ~ file: page.service.js:639 ~ collectionItemId:', collectionItemId);
        collectionItemId =
          collectionItemId && typeof collectionItemId === 'string'
            ? replaceUnderscoreWithSlash(collectionItemId)
            : collectionItemId;
        console.log('🚀 ~ file: page.service.js:645 ~ collectionItemId #2:', collectionItemId);
        itemData =
          responseDataArr && responseDataArr.length
            ? responseDataArr.find((responseData) => responseData[uniqueKey] == collectionItemId)
            : {};

        //Fallback check #1
        if (typeof itemData === 'undefined') {
          const isNested = Object.keys(responseData).some(function (key) {
            return responseData[key] && typeof responseData[key] === 'object';
          });

          if (isNested) {
            responseDataArr = Object.keys(responseData).map((key) => {
              return responseData[key] ? responseData[key] : '';
            });

            itemData =
              responseDataArr && responseDataArr.length
                ? responseDataArr.find(
                    (responseData) => responseData[uniqueKey] == collectionItemId,
                  )
                : {};
          }
        }
        //Fallback check #2
        if (typeof itemData === 'undefined') {
          itemData = responseDataArr && responseDataArr.length ? responseData : {};
          console.log('==> itemData #2 :>> ', itemData);
        }
      } else {
        itemData =
          responseData && responseData.length
            ? responseData.find((responseData) => responseData[uniqueKey] == collectionItemId)
            : {};
      }
    }
    if (itemData) {
      const collectionData = await checkCollectionByName(projectId, collectionId);
      const newItemData = buildItemData(itemData, responseMapping, collectionItemId, uniqueKey);
      result = {
        itemData: newItemData,
        collectionId,
        collectionItemId,
        fields: collectionData ? collectionData.fields : '',
      };
    }
  } catch (error) {
    console.log('==> jsDomDetailPageContent doProcessExternalAPIResponseData error :>> ', error);
  }
  return result;
};

const sendDataToExternalAPI = async (req, body) => {
  console.log('**** Going to send Data to External API :>> ');
  const {
    db,
    projectId,
    user,
    params,
    project,
    environment,
    enableProfiling,
    headers,
    tenant,
    enableAuditTrail,
    subTenant,
  } = req;
  const authData = { user, tenant, subTenant };
  const reqBody = {
    db,
    body,
    params,
    project,
    projectId,
    enableAuditTrail,
    environment,
    headers,
    enableProfiling,
  };

  const response = await processExternalAPI(reqBody, authData);

  let { totalRecords } = response ? response : {};
  if (response.exportFile) {
    //This shouldn't be the case. Verify it.
  } else {
    const responseObj = totalRecords
      ? { ...response.responseData, totalRecords }
      : response.responseData;
    return responseObj;
  }
};

const jsDomUpdatePageContent = async (
  req,
  res,
  itemData,
  pageContent,
  collectionId,
  collectionItemId,
  user,
  s3Url,
  processSourceDateFormat = false,
) => {
  const { timezone } = req;
  if (itemData) {
    const jsDom = new JSDOM(pageContent, { includeNodeLocations: true });
    const { window } = jsDom;
    const { document } = window;

    let scriptText = `
    console.log('==> Setting __ssr_dp_ keys in session storage...');
      Object.keys(window.sessionStorage).map(sessionKey => {
        if(sessionKey.startsWith('__ssr_dp_')) {
        window.sessionStorage.removeItem(sessionKey);
        }
      })
      window.sessionStorage.setItem('${`__ssr_dp_colItem_${collectionId}_${collectionItemId}`}', '${JSON.stringify(
        itemData,
      )}')
    window.sessionStorage.setItem('__ssr_dp_colId', '${collectionId}')
    window.sessionStorage.setItem('__ssr_dp_colItemId', '${collectionItemId}')
    `;
    let script = document.createElement('script');
    script.type = 'text/javascript';
    const inlineCode = document.createTextNode(scriptText);
    script.appendChild(inlineCode);
    let head = document.getElementsByTagName('head')[0];
    head.appendChild(script);

    let visibilityElements = document.querySelectorAll('[data-vis-condition]');

    if (visibilityElements && visibilityElements.length) {
      let compVisibilityDataJson = {
        user,
        itemData,
      };

      visibilityElements.forEach((visibilityElem) => {
        processComponentVisibilityCondition(visibilityElem, compVisibilityDataJson);
      });
    }

    searchQueryFromURL(req, document);
    await loadDynamicFilterDataIntoElements(req, res, document, itemData);
    const dataField = `data-${collectionId}`;
    const dataURLField = `data-url-${collectionId}`;
    const dataImageTag = `data-img-src-${collectionId}`;
    const dataVideoTag = `data-video-src-${collectionId}`;
    const dataAudioTag = `data-audio-src-${collectionId}`;

    let hyperLinks = document.querySelectorAll('[data-path-collection-name]');
    let imageElements = document.querySelectorAll(`[${dataImageTag}]`);
    let videoElements = document.querySelectorAll(`[${dataVideoTag}]`);
    let audioElements = document.querySelectorAll(`[${dataAudioTag}]`);
    let textContentElements = document.querySelectorAll(`[${dataField}], [data-filter-id]`);
    let urlContentElements = document.querySelectorAll(`[${dataURLField}]`);
    let allPageButtonsAndLinks = document.querySelectorAll('a, button');

    if (
      (textContentElements || imageElements || hyperLinks || urlContentElements || videoElements) &&
      collectionId &&
      collectionItemId
    ) {
      textContentElements.forEach((textElement) => {
        const textElementInnerHtml = textElement.innerHTML;
        textElement.innerHTML = `<i class='fa fa-spinner fa-spin'></i>`;
        let fieldName = textElement.getAttribute(dataField);

        let type = textElement.getAttribute('type');
        if (!fieldName) {
          textElement.style.display = 'block';
          textElement.innerHTML = textElementInnerHtml;
        } else {
          if (fieldName.includes('"') && 'functionType' in JSON.parse(fieldName)) {
            textElement.innerHTML = '';
            textElement.textContent = getDerivedFieldDataForPage(fieldName, itemData, timezone);
          } else {
            if (BelongsToReferenceField.includes(type)) {
              const { nestedFieldName } = JSON.parse(textElement.getAttribute('metaData'));
              if (!fieldName.includes('.')) {
                fieldName = fieldName + '.' + nestedFieldName;
              }
            }
            const fieldType = textElement.getAttribute('data-field-type');
            const value = parseValueFromDataForPage(itemData, fieldName) || '';
            if (htmlRegex.test(value)) {
              textElement.innerHTML = '';
              textElement.innerHTML = value;
            } else if (fieldType === 'boolean') {
              textElement.innerHTML = '';
              textElement.textContent = value ? 'Yes' : 'No';
            } else {
              textElement.innerHTML = '';
              textElement.textContent = value ? value : value === 0 ? 0 : '';
            }
          }
          textElement.style.display = 'block';
        }
      });

      hyperLinks.forEach((element) => {
        const fieldName = element.getAttribute('data-path-field-name');
        if (fieldName && !element.getAttribute('data-path-collection-item-id-from')) {
          if (
            !(
              element.hasAttribute('data-gjs') &&
              element.getAttribute('data-gjs') === 'data-table-link'
            )
          ) {
            const href = element.getAttribute('href');
            let fieldHref = fieldName ? parseValueFromDataForPage(itemData, fieldName) : '';

            if (fieldHref && typeof fieldHref === 'string' && fieldHref.includes(',')) {
              fieldHref = fieldHref.split(', ');
              fieldHref = fieldHref[0];
            }

            const replaceHref = href.replace(fieldName, fieldHref);
            element.setAttribute('href', replaceHref);
          }
        }
      });

      urlContentElements.forEach((element) => {
        const fieldType = element.getAttribute('data-field-type');
        if (fieldType === 'file') {
          replaceContentOfFileLinkElements(s3Url, itemData, element, dataURLField, pageContent);
        } else {
          const fieldName = element.getAttribute(dataURLField);
          const href = element.getAttribute(dataURLField);
          const replaceHref = href.replace(
            fieldName,
            parseValueFromDataForPage(itemData, fieldName),
          );
          element.setAttribute('href', replaceHref);
        }
      });

      imageElements.forEach((imageElement) => {
        const fieldName = imageElement.getAttribute(dataImageTag);
        const previewIcon = elementAttribute(imageElement, 'data-preview-icon');
        let itemImageData = fieldName ? parseValueFromDataForPage(itemData, fieldName) : '';
        if (Array.isArray(itemImageData)) {
          itemImageData = itemImageData[0];
        }
        let imageSrcUrl;
        if (itemImageData) {
          if (typeof itemImageData === 'object') {
            const imageKey = itemImageData.key;
            imageSrcUrl = previewIcon
              ? itemImageData[previewIcon]
              : itemImageData.isExternalUrl
                ? itemImageData.url
                : itemImageData.isPrivate === true
                  ? `https://drapcode-static.s3.amazonaws.com/img/placeholder-img.png`
                  : imageKey
                    ? `${s3Url}${imageKey}`
                    : imageSrcUrl;

            if (itemImageData.isPrivate === true) {
              addDownloadAttributeForPrivateFiles(imageElement, itemImageData, itemData.uuid);
            }
          } else if (typeof itemImageData === 'string' && itemImageData.startsWith('http')) {
            imageSrcUrl = itemImageData;
          }
          imageElement.src = imageSrcUrl;
        }
      });

      videoElements.forEach((videoElement) => {
        const fieldName = videoElement.getAttribute(dataVideoTag);
        const videoType = videoElement.getAttribute('data-video-type');
        let itemVideoData = fieldName ? parseValueFromDataForPage(itemData, fieldName) : '';
        if (itemVideoData && ['youtube-nocookie', 'youtube', 'vimeo'].includes(videoType)) {
          const iframeVideoSrc = videoElement.getAttribute('src');
          videoElement.src = iframeVideoSrc
            ? getIframeVideoUrlForYoutubeOrVimeo(iframeVideoSrc, itemVideoData, videoType)
            : '';
        } else if (itemVideoData) {
          videoElement.src = itemVideoData;
        } else {
          videoElement.src = '';
        }
      });

      audioElements.forEach((audioElement) => {
        const fieldName = audioElement.getAttribute(dataAudioTag);
        const audioType = audioElement.getAttribute('data-audio-type');
        const isAutoplay = audioElement.hasAttribute('autoplay')
          ? audioElement.getAttribute('autoplay')
          : false;
        const itemAudioData = fieldName ? parseValueFromDataForPage(itemData, fieldName) : '';

        if (itemAudioData) {
          if (audioType === 'file') {
            audioElement.src =
              itemAudioData.isPrivate === true
                ? `https://drapcode-static.s3.amazonaws.com/img/placeholder-audio.png`
                : `${s3Url}${itemAudioData.key}`;

            if (itemAudioData.isPrivate === true) {
              addDownloadAttributeForPrivateFiles(audioElement, itemAudioData, itemData.uuid);
            }
          } else {
            audioElement.src = itemAudioData;
          }
          if (isAutoplay) {
            audioElement.autoplay = true;
            audioElement.play();
          }
        } else {
          audioElement.src = '';
        }
      });

      allPageButtonsAndLinks.forEach((element) => {
        const isParentIsCMS = element.closest(
          '[data-js="data-table"], [data-js="data-group"], [data-js="child-data-group"], [data-js="data-list"],[data-js="search-form"], [data-js="child-data-group-file"] ',
        );
        if (
          element?.tagName === 'A' &&
          element.getAttribute('data-path-collection-item-id-from') === 'pageCollection'
        ) {
          const fieldName = element.getAttribute('data-path-field-name');
          if (fieldName) {
            if (
              !(
                element.hasAttribute('data-gjs') &&
                element.getAttribute('data-gjs') === 'data-table-link'
              )
            ) {
              const href = element.getAttribute('href');
              let fieldHref = fieldName ? parseValueFromDataForPage(itemData, fieldName) : '';

              if (fieldHref && typeof fieldHref === 'string' && fieldHref.includes(',')) {
                fieldHref = fieldHref.split(', ');
                fieldHref = fieldHref[0];
              }

              const replaceHref = href.replace(fieldName, fieldHref);
              element.setAttribute('href', replaceHref);
            }
          }
        }
        if (!isParentIsCMS) {
          element.setAttribute('data-item-id', itemData['uuid']);
          element.setAttribute('data-collection-id', collectionId);

          const snipCartElem = document.getElementById('snipcart');
          const isSnipCartActive = typeof snipCartElem != 'undefined' && snipCartElem != null;
          if (isSnipCartActive && element.classList.contains('snipcart-add-item')) {
            loadSnipcartItemData(element, itemData, s3Url);
          }
        }
      });
    }

    loadLoggednInUserDataIntoElements(window, user, timezone, s3Url);
    loadLoggednInUserTenantDataIntoElements(window, user, timezone, s3Url);
    loadLoggedInUserSettingsDataIntoElements(window, user, timezone, s3Url);
    loadLoggedInSubTenantDataIntoElements(window, user, timezone, s3Url);

    const allForms = document.querySelectorAll('[data-form-collection=' + collectionId + ']');
    let forms = allForms ? allForms : '';
    forms && forms.forEach((formEl) => collectionFormDetailForUpdate(formEl, itemData));
    addDynamicDataIntoFormElements(document, req, itemData, processSourceDateFormat);
    pageContent = jsDom.serialize();
  }
  return pageContent;
};

const extractItemIdFromURL = (originalUrl, collectionItemId) => {
  const urlArray = originalUrl.split('/');
  // const urlCollectionId = urlArray[urlArray.length - 2];
  collectionItemId = urlArray[urlArray.length - 1];
  return collectionItemId;
};

const buildItemData = (itemData, responseMapping, collectionItemId, uniqueKey) => {
  let newItemData = {};
  let responseMappingTranspose = [];

  responseMapping &&
    Object.keys(responseMapping).map((obj) => {
      const key = obj;
      const value = responseMapping[obj];
      if (value && typeof value === 'object') {
        if (responseMappingTranspose[key]) {
          responseMappingTranspose[key].push(value);
        } else {
          responseMappingTranspose[key] = value;
        }
      } else {
        if (responseMappingTranspose[value]) {
          responseMappingTranspose[value].push(key);
        } else {
          responseMappingTranspose[value] = [key];
        }
      }
    });

  if (responseMappingTranspose) {
    if (itemData) {
      Object.keys(itemData).map((itemKey) => {
        if (responseMappingTranspose[itemKey]) {
          let transposedData = responseMappingTranspose[itemKey];
          if (transposedData && transposedData.length > 1) {
            transposedData.map((transposedDataKey) => {
              newItemData[transposedDataKey] = itemData[itemKey];
            });
          } else {
            if (
              transposedData &&
              typeof transposedData === 'object' &&
              !Array.isArray(transposedData)
            ) {
              const { dataSourceField, refCollectionField } = transposedData || {};

              if (dataSourceField) {
                const itemDatasourceFieldObjKey = `${itemKey}.${dataSourceField}`;
                const isDatasourceFieldPropExist = _.has(itemData, itemDatasourceFieldObjKey);
                const itemRefCollectionFieldObjKey = `${itemKey}.${refCollectionField}`;
                const isRefCollectionPropExist = _.has(itemData, itemRefCollectionFieldObjKey);
                if (isDatasourceFieldPropExist) {
                  const itemKeyValue = itemData[itemKey];
                  newItemData[itemKey] = itemKeyValue;
                  const itemDatasourcePropKeyValue = _.get(itemData, itemDatasourceFieldObjKey);
                  if (!isRefCollectionPropExist) {
                    itemKeyValue[refCollectionField] = itemDatasourcePropKeyValue;
                    newItemData[itemKey] = itemKeyValue;
                  }
                } else {
                  newItemData[itemKey] = '';
                }
              } else {
                newItemData[transposedData[0]] = itemData[itemKey];
              }
            } else {
              newItemData[transposedData[0]] = itemData[itemKey];
            }
          }
        }
      });
      //Handling Reference Fields in Non-Persistent Data
      Object.keys(responseMappingTranspose)
        .filter((responseMapKey) => responseMapKey.includes('.') || responseMapKey.includes('['))
        .map((responseMapKey) => {
          let transposedRefData = responseMappingTranspose[responseMapKey];
          if (transposedRefData && transposedRefData.length > 1) {
            transposedRefData.map((transposedRefDataKey) => {
              let value = _.get(itemData, responseMapKey);
              newItemData[transposedRefDataKey] = value;
            });
          } else {
            let value = _.get(itemData, responseMapKey);
            newItemData[transposedRefData[0]] = value;
          }
        });
    }
  } else {
    newItemData = itemData;
  }

  if (!newItemData['uuid']) {
    newItemData['uuid'] =
      // eslint-disable-next-line no-prototype-builtins
      uniqueKey && itemData && itemData.hasOwnProperty(uniqueKey)
        ? itemData[uniqueKey]
        : collectionItemId;
  }
  if (!newItemData['_data_source_rest_api_primary_id']) {
    newItemData['_data_source_rest_api_primary_id'] =
      // eslint-disable-next-line no-prototype-builtins
      uniqueKey && itemData && itemData.hasOwnProperty(uniqueKey)
        ? itemData[uniqueKey]
        : collectionItemId;
  }
  if (!newItemData['isNonPersistentCollection']) {
    newItemData['isNonPersistentCollection'] = true;
  }
  if (!newItemData['nonPersistentCollectionResponseMapping']) {
    newItemData['nonPersistentCollectionResponseMapping'] = responseMapping;
  }

  return newItemData;
};

const searchQueryFromURL = (req, document) => {
  const searchQuery = req._parsedOriginalUrl.search;
  if (searchQuery && searchQuery.length > 0) {
    const searchParams = new URLSearchParams(searchQuery);
    let genericSearchFormElements = document.querySelectorAll('[data-gjs=page-search-form]');
    if (genericSearchFormElements) {
      genericSearchFormElements.forEach((element) => {
        for (let searchObj of searchParams.keys()) {
          const searchElement = element.querySelector('[name=' + searchObj + ']');
          if (searchElement) {
            searchElement.value = searchParams.get(searchObj);
          }
        }
      });
    }
  }
};

const loadDynamicFilterDataIntoElements = async (req, res, document, itemData) => {
  let filterElements = document.querySelectorAll('[data-filter-collection]');
  const { db, headers, project, projectId } = req;
  const tenantObj = {
    tenant: req.tenant,
    subTenant: req.subTenant,
  };
  const projectObj = {
    projectId: projectId,
    project: project,
    dateFormat: project.dateFormat,
    enableProfiling: req.enableProfiling,
  };
  for (const element of filterElements) {
    const elementInnerHtml = element.innerHTML;
    element.innerHTML = `<i class='fa fa-spinner fa-spin'></i>`;
    const filterId = element.getAttribute('data-filter-id');
    const collection = element.getAttribute('data-filter-collection');
    const paramsObj = { collectionName: collection, filterId };
    const query = addExternalQueryParamInUrl(element, itemData);
    const { code, result } = await collectionFilterItems(
      db,
      projectObj,
      paramsObj,
      tenantObj,
      headers,
      query,
    );

    if (code === 200) {
      const filterResult = result;
      if (filterResult) {
        if (typeof filterResult !== 'object') {
          element.innerHTML = elementInnerHtml;
          element.textContent = filterResult;
          element.style.display = 'block';
        }
      } else {
        element.innerHTML = elementInnerHtml;
      }
    } else {
      element.innerHTML = elementInnerHtml;
    }
  }
};

const addExternalQueryParamInUrl = (element, itemData) => {
  const attr = element.attributes;
  const externalQueryParam = [];
  for (const key in attr) {
    const el = attr[key];
    if (typeof el === 'object' && el.name.includes('external-params-')) {
      externalQueryParam.push({ [el.name.replace('external-params-', '')]: el.value });
    }
  }
  if (!externalQueryParam || !externalQueryParam.length) return {};
  const query = {};

  externalQueryParam.forEach((param) => {
    const key = Object.keys(param);
    const paramKey = param[key];
    if (paramKey && itemData) {
      const extParamValue = itemData[paramKey];
      query[key] = extParamValue;
    }
  });

  return query;
};

const getDerivedFieldDataForPage = (derivedFieldData, item, user, timezone) => {
  const functionDef = JSON.parse(derivedFieldData);
  const { parentFieldName } = functionDef;
  let textContent = '';
  if (parentFieldName) {
    textContent =
      item[parentFieldName] &&
      item[parentFieldName]
        .map((innerItem) => {
          return prepareFunction(functionDef, innerItem, user, null, null, timezone);
        })
        .join(', ');
  } else {
    textContent = prepareFunction(functionDef, item, user, null, null, timezone);
  }
  return textContent;
};

const parseValueFromDataForPage = (data, fieldName) => {
  let value = '';
  if (fieldName.includes('functionType')) {
    fieldName = fieldName.replaceAll("'", '"');
    const parsedField = JSON.parse(`${fieldName}`);
    value = prepareFunction(parsedField, data);
    if (!value || value == 'undefined' || value === 'undefined') {
      value = '';
    }
    return value;
  } else {
    return parseValueFromData(data, fieldName);
  }
};

const loadSnipcartItemData = (element, itemData, s3Url) => {
  const itemName = elementAttribute(element, 'data-item-name');
  const itemPrice = elementAttribute(element, 'data-item-price');
  const itemDescription = elementAttribute(element, 'data-item-description');
  const itemImageURL = elementAttribute(element, 'data-item-image');
  const collectionName = elementAttribute(element, 'data-collection-id');

  if (itemData[itemName]) {
    element.setAttribute('data-item-name', itemData[itemName]);
  }
  if (itemData[itemPrice]) {
    element.setAttribute('data-item-price', itemData[itemPrice]);
  }
  if (itemData[itemDescription]) {
    element.setAttribute('data-item-description', itemData[itemDescription]);
  }
  if (itemData[itemImageURL]) {
    if (typeof itemData[itemImageURL] === 'object') {
      const imgSrcURL =
        itemData[itemImageURL].isPrivate === true
          ? `https://drapcode-static.s3.amazonaws.com/img/placeholder-img.png`
          : s3Url + itemData[itemImageURL].key;
      element.setAttribute('data-item-image', imgSrcURL);
      if (itemData[itemImageURL].isPrivate === true) {
        addDownloadAttributeForPrivateFiles(element, itemData[itemImageURL], itemData.uuid);
      }
    } else {
      element.setAttribute('data-item-image', itemData[itemImageURL]);
    }
  }
  if (itemData['uuid'] && itemData[itemPrice]) {
    element.setAttribute(
      'data-item-url',
      `${collectionName}/${itemData['uuid']}/${itemData[itemPrice]}/validate-product.json`,
    );
  }
};

const loadLoggednInUserDataIntoElements = (window, user, timezone, s3Url) => {
  const { document } = window;
  let sessionAttributes = document.querySelectorAll('[data-session]');

  if (sessionAttributes) {
    if (user && user !== 'undefined') {
      const loggedInUser = user;
      sessionAttributes.forEach((element) => {
        const fieldName = element.getAttribute('data-session');
        loadDataIntoElements(element, fieldName, loggedInUser, timezone, s3Url);
      });
    }
  }
};

const loadLoggednInUserTenantDataIntoElements = (window, user, timezone, s3Url) => {
  const { document } = window;
  let sessionAttributes = document.querySelectorAll('[data-session-tenant]');

  if (sessionAttributes) {
    if (user && user !== 'undefined' && user.tenantId && user.tenantId.length) {
      const loggedInUserTenants = user && user !== 'undefined' ? user.tenantId : [];
      const loggedInUserTenant =
        loggedInUserTenants && loggedInUserTenants.length > 0 ? loggedInUserTenants[0] : '';
      sessionAttributes.forEach((element) => {
        const fieldName = element.getAttribute('data-session-tenant');
        loadDataIntoElements(element, fieldName, loggedInUserTenant, timezone, s3Url);
      });
    }
  }
};

const loadLoggedInUserSettingsDataIntoElements = (window, user, timezone, s3Url) => {
  const { document } = window;
  let sessionAttributes = document.querySelectorAll('[data-session-user-settings]');
  if (sessionAttributes) {
    const loggedInUserTenants = user && user !== 'undefined' ? user.tenantId : [];
    const loggedInUserTenant =
      loggedInUserTenants && loggedInUserTenants.length > 0 ? loggedInUserTenants[0] : '';
    if (user && user !== 'undefined' && user.userSettingId && user.userSettingId.length) {
      const loggedInUserSetting = extractUserSettingFromUserAndTenant(user, loggedInUserTenant);
      sessionAttributes.forEach((element) => {
        const fieldName = element.getAttribute('data-session-user-settings');
        loadDataIntoElements(element, fieldName, loggedInUserSetting, timezone, s3Url);
      });
    }
  }
};

const loadLoggedInSubTenantDataIntoElements = async (window, user, timezone, s3Url) => {
  const { document } = window;
  let sessionAttributes = document.querySelectorAll('[data-session-sub-tenant]');
  if (sessionAttributes) {
    const loggedInUserTenants = user && user !== 'undefined' ? user.tenantId : [];
    const loggedInUserTenant =
      loggedInUserTenants && loggedInUserTenants.length > 0 ? loggedInUserTenants[0] : '';
    if (
      user &&
      user !== 'undefined' &&
      user.subTenantId &&
      user.subTenantId.length &&
      loggedInUserTenant
    ) {
      const loggedInSubTenant = extractFirstSubTenantIdFromUserAndTenantId(
        user,
        loggedInUserTenant.uuid,
      );
      console.log('loadLoggedInSubTenantDataIntoElements ~ loggedInSubTenant:', loggedInSubTenant);
      sessionAttributes.forEach((element) => {
        const fieldName = element.getAttribute('data-session-sub-tenant');
        loadDataIntoElements(element, fieldName, loggedInSubTenant, timezone, s3Url);
      });
    }
  }
};

const collectionFormDetailForUpdate = (form, item) => {
  const isDisableItemId = form && form.hasAttribute('disableitemid');
  if (!isDisableItemId) {
    form.method = 'put';
    const synthesizedItemId =
      item.uuid && typeof item.uuid === 'string'
        ? replaceSlashWithUnderscore(item.uuid)
        : item.uuid;

    form.setAttribute('action', form.getAttribute('action') + '/' + synthesizedItemId);
  }
};

const addDynamicDataIntoFormElements = (
  document,
  req,
  itemData = null,
  processSourceDateFormat = false,
) => {
  let allForms = document.querySelectorAll('form');
  let forms = allForms ? allForms : '';
  const collectionKey = 'data-form-element-collection';
  let { project } = req;
  project.projectDateFormat = project.projectDateFormat || 'YYYY-MM-DD';
  forms.forEach((form) => {
    const collectionFormElements = form.querySelectorAll(`[${collectionKey}]`);
    collectionFormElements.forEach((collectionElement) => {
      let fieldName = collectionElement.getAttribute(collectionKey);
      //Override Field name based on Response Mapping for Non-Persistent Data
      let fieldValue = itemData && fieldName ? parseValueFromDataForPage(itemData, fieldName) : '';
      if (!fieldValue && collectionElement.type === 'number') {
        fieldValue = '0';
      }
      if (fieldValue && fieldValue !== 'undefined') {
        insertFormElementValue(
          fieldValue,
          collectionElement,
          project.projectDateFormat,
          processSourceDateFormat,
        );
      }
    });
  });
};

const elementAttribute = (element, key) => {
  return element.getAttribute(key);
};

const isCheckbox = (element) => element.type === 'checkbox';
const isRadio = (element) => element.type === 'radio';

const addDownloadAttributeForPrivateFiles = (element, itemImageData, itemUuid) => {
  const { uuid, collectionName, collectionField = '', originalName } = itemImageData;
  element.setAttribute(
    'onclick',
    `fetchFile("${itemUuid}","${uuid}","${collectionName}","${collectionField}","${originalName}")`,
  );
};

const getIframeVideoUrlForYoutubeOrVimeo = (iframeSrc, data, videoType) => {
  if (videoType === 'youtube' || videoType === 'youtube-nocookie') {
    // eslint-disable-next-line no-useless-escape
    const videoId = data.match(/^.*(youtu.be\/|v\/|e\/|u\/\w+\/|embed\/|v=)([^#\&\?]*).*/);
    const position = videoType === 'youtube' ? 30 : 39;
    return videoId && videoId[2]
      ? iframeSrc.slice(0, position) + videoId[2] + iframeSrc.slice(position)
      : '';
  }
  if (videoType === 'vimeo') {
    const videoId = data.match(
      // eslint-disable-next-line no-useless-escape
      /https?:\/\/(?:www\.|player\.)?vimeo.com\/(?:channels\/(?:\w+\/)?|groups\/([^\/]*)\/videos\/|album\/(\d+)\/video\/|video\/|)(\d+)(?:$|\/|\?)/,
    );
    return videoId && videoId[3] ? iframeSrc.slice(0, 31) + videoId[3] + iframeSrc.slice(31) : '';
  }
};

const replaceContentOfFileLinkElements = (
  s3Url,
  item,
  htmlElement,
  dataURLField = null,
  pageContent,
) => {
  const jsDom = new JSDOM(pageContent, { includeNodeLocations: true });
  const { window } = jsDom;
  const { document } = window;
  let fieldName;
  if (dataURLField) {
    fieldName = htmlElement.getAttribute(dataURLField);
  } else {
    fieldName = htmlElement.getAttribute('data-text-content');
  }
  const type = htmlElement.getAttribute('data-field-type');
  if (fieldName) {
    const value = parseValueFromDataForPage(item, fieldName);
    if (type === 'file') {
      let imageUrl = '';
      let fileName = '';
      let data = '';
      if (typeof value === 'object' && !Array.isArray(value)) {
        imageUrl = s3Url + value.key;
        fileName = value.originalName;
        if (value.isPrivate === true) {
          addDownloadAttributeForPrivateFiles(htmlElement, value, item.uuid);
        } else {
          htmlElement.href = imageUrl ? imageUrl : '';
        }
        htmlElement.innerText = fileName ? fileName : imageUrl;
      } else if (value && Array.isArray(value)) {
        data = value.map((record) => {
          const imageUrl = record && record.key ? s3Url + record.key : '';
          const fileName = record && record.originalName ? record.originalName : '';
          // eslint-disable-next-line no-undef
          const anchorLink = document.createElement('a');
          if (record.isPrivate === true) {
            addDownloadAttributeForPrivateFiles(anchorLink, record, item.uuid);
          } else {
            anchorLink.href = imageUrl;
          }
          anchorLink.textContent = fileName || imageUrl;
          anchorLink.id = htmlElement.id;
          anchorLink.classList = htmlElement.classList;
          return anchorLink;
        });
        htmlElement.replaceWith(...data);
      }
      return;
    }
  }
};

const loadDataIntoElements = (element, fieldName, data, timezone, s3Url) => {
  const fieldType = element.getAttribute('data-field-type');
  const previewIcon = elementAttribute(element, 'data-preview-icon');
  //TODO:need more reliable way to fix this
  if ((fieldType && fieldType === 'file') || element?.tagName === 'IMG') {
    let itemImageData = fieldName ? parseValueFromDataForPage(data, fieldName) : '';
    if (Array.isArray(itemImageData)) {
      itemImageData = itemImageData[0];
    }
    let imageSrcUrl;
    if (itemImageData) {
      if (typeof itemImageData === 'object') {
        const imageKey = itemImageData.key;
        if (imageKey)
          imageSrcUrl = previewIcon
            ? itemImageData[previewIcon]
            : itemImageData.isPrivate === true
              ? `https://drapcode-static.s3.amazonaws.com/img/placeholder-img.png`
              : s3Url + imageKey;
      } else if (typeof itemImageData === 'string' && itemImageData.startsWith('http')) {
        imageSrcUrl = itemImageData;
      }
      element.src = imageSrcUrl;
      if (itemImageData.isPrivate === true) {
        addDownloadAttributeForPrivateFiles(element, itemImageData, data.uuid);
      }
      element.textContent = itemImageData.originalName;
      const hiddenInput = element.parentElement.querySelector(
        `input[type="hidden"][name="${fieldName}"]`,
      );
      if (hiddenInput) {
        hiddenInput.value = JSON.stringify(itemImageData);
      } else {
        console.error('Hidden input not found!');
      }
    }
  } else if (
    element?.tagName === 'A' &&
    element.getAttribute('data-path-collection-item-id-from') === 'session'
  ) {
    //TODO: Check if it can be handled with JsDom
    // if (element.id) {
    //   const elementWithHrefWithItemValue = renderLinkColumnData(
    //     window,
    //     loggedInUserTenant,
    //     element,
    //   );
    //   document.getElementById(element.id).replaceWith(elementWithHrefWithItemValue);
    // }
  } else {
    //TODO: this style is temporary solution to show hidden element which we hide on project build->
    //default text does not appear on page load
    element.style.display = 'block';
    if (fieldName.includes('"') && 'functionType' in JSON.parse(fieldName)) {
      element.textContent = getDerivedFieldDataForPage(fieldName, data, timezone);
    } else {
      element.textContent = data ? parseValueFromDataForPage(data, fieldName) : '';
    }
  }
};

const insertFormElementValue = (
  data,
  element,
  projectDateFormat,
  processSourceDateFormat = false,
) => {
  if (isCheckbox(element)) {
    if (data && !['boolean', 'object'].includes(typeof data) && data.includes(',')) {
      const dataArr = data.split(',');
      if (dataArr && dataArr.includes(element.value)) {
        element.setAttribute('checked', true);
      }
    } else if (data && element.value === data) {
      element.setAttribute('checked', true);
    }
  } else if (isRadio(element)) {
    if (data && element.value === data) {
      element.setAttribute('checked', true);
    }
  } else if (element.type === 'file') {
    let fileDisplay = element.parentElement.getElementsByClassName('file-list-display')[0];
    if (data && typeof data === 'object') {
      fileDisplay.innerHTML = data.originalName;
    }
    if (data && Array.isArray(data)) {
      const fileNameList = data.map((file) => {
        return file.originalName ? file.originalName : '';
      });
      fileDisplay.innerHTML = fileNameList.join(',');
    }
    const hiddenElement = element.parentElement.querySelector(
      `input[name="${element.name}"][type='hidden']`,
    );
    hiddenElement.setAttribute('value', typeof data === 'object' ? JSON.stringify(data) : '');
  } else if (['date', 'datetime-local'].includes(element.type)) {
    const showTime = element.type === 'datetime-local';
    const datenTime = getDateTimeFormat(projectDateFormat, showTime);
    const sourceDateFormat = element.getAttribute('sourcedateformat');
    console.log(
      '🚀 ~ insertFormElementValue ~ data:',
      data,
      '~ datenTime:',
      datenTime,
      '~ sourceDateFormat:',
      sourceDateFormat,
      '~ processSourceDateFormat:',
      processSourceDateFormat,
    );
    let dateValue = '';
    if (sourceDateFormat && processSourceDateFormat) {
      const sourceDateTimeFormat = getDateTimeFormat(sourceDateFormat, showTime);
      const sourceDateValue = data
        ? flatpickr.formatDate(new Date(data), sourceDateTimeFormat)
        : '';
      console.log('🚀 ~ insertFormElementValue ~ sourceDateValue IF:', sourceDateValue);
      dateValue = sourceDateValue ? flatpickr.formatDate(new Date(sourceDateValue), datenTime) : '';
      console.log('🚀 ~ insertFormElementValue ~ dateValue IF:', dateValue);
    } else {
      dateValue = data ? flatpickr.formatDate(new Date(data), datenTime) : '';
      console.log('🚀 ~ insertFormElementValue ~ dateValue ELSE:', dateValue);
    }
    console.log('🚀 ~ insertFormElementValue ~ dateValue FINAL:', dateValue);

    const placeholder = element.placeholder;
    element.setAttribute('autocomplete', 'off');
    element.setAttribute(
      'placeholder',
      showTime ? `${placeholder} (YYYY-MM-DD HH:MM)` : `${placeholder}  ${projectDateFormat}`,
    );
    element.setAttribute('flat-picker-date-type', showTime ? 'datetime-local' : 'date');
    element.setAttribute('isprocessed', true);
    element.setAttribute('value', dateValue);
  } else if (element.tagName === 'SELECT') {
    //TODO: For future
    console.log('This is for Select type');
  } else if (element.tagName === 'TEXTAREA' && element.hasAttribute('data-show-editor')) {
    element.setAttribute('value', data ? data : '');
  } else if (element.type === 'tel') {
    element.setAttribute('value', data ? data : '');
  } else if (element.type === 'slug') {
    element.setAttribute('value', data ? data : '');
  } else {
    if (!data || data == 'undefined' || data === 'undefined') {
      data = data === 0 ? '0' : '';
    }
    element.setAttribute('value', data);
  }
};

const getDateTimeFormat = (dateFormat, showTime) => {
  if (showTime) return 'Y-m-d H:i';
  switch (dateFormat) {
    case 'MM/DD/YY':
      return 'm/d/y';
    case 'MM-DD-YY':
      return 'm-d-y';
    case 'MM/DD/YYYY':
      return 'm/d/Y';
    case 'MM-DD-YYYY':
      return 'm-d-Y';
    case 'DD-MM-YY':
      return 'd-m-y';
    case 'DD/MM/YY':
      return 'd/m/y';
    case 'DD-MM-YYYY':
      return 'd-m-Y';
    case 'DD/MM/YYYY':
      return 'd/m/Y';
    case 'YYYY-MM-DD':
      return 'Y-m-d';
    case 'YYYY/MM/DD':
      return 'Y/m/d';
    case 'YYYY-DD-MM':
      return 'Y-d-m';
    case 'YYYY/DD/MM':
      return 'Y/d/m';
    default:
      return 'Y-m-d';
  }
};

const doProcessForCollectionData = async (req, collectionItemId, collectionId) => {
  let result = {};
  const { db, headers, projectId } = req;
  const { authorization } = headers;

  if (collectionId && collectionItemId) {
    const collectionData = await checkCollectionByName(projectId, collectionId);
    if (collectionItemId.includes('_')) {
      collectionItemId = collectionItemId.split('_')[1];
    }
    let itemData = {};
    if (collectionId !== 'reset-password') {
      const itemDataResponse = await processItemById(
        db,
        projectId,
        collectionData,
        collectionItemId,
        authorization,
      );
      itemData = itemDataResponse ? itemDataResponse.data : {};
    }
    result = {
      itemData,
      collectionId,
      collectionItemId,
      fields: collectionData ? collectionData.fields : '',
    };
  }
  return result;
};

// JsDOM elements clear visibility attribute
export const jsDomClearVisibilityAttr = (pageContent) => {
  console.log('*************************');
  console.log('==> JSDOMing to Clear Visibility Attribute Starts...');
  console.log('*************************');

  const jsDom = new JSDOM(pageContent, { includeNodeLocations: true });
  const { window } = jsDom;
  const { document } = window;
  let visibilityElements = document.querySelectorAll('[data-vis-condition]');
  if (visibilityElements && visibilityElements.length) {
    visibilityElements.forEach((visibilityElem) => {
      processComponentVisibilityAttr(visibilityElem);
    });
    pageContent = jsDom.serialize();
  }

  console.log('*************************');
  console.log('==> JSDOMing to Clear Visibility Attribute Ends...');
  console.log('*************************');

  return pageContent;
};

function processComponentVisibilityAttr(visibilityElem) {
  const visConditionJson = parseVisibilityCondition(visibilityElem);
  const visThenCondition = visConditionJson['visThenCondition'];
  const visWhenUserStatus = visConditionJson['visWhenUserStatus'];
  const visWhenCollectionFrom = visConditionJson['visWhenCollectionFrom'];
  const visWhenCollection = visConditionJson['visWhenCollection'];
  const visEnvHide = visConditionJson['visEnvHide'];

  if (visWhenCollectionFrom && visWhenCollection) {
    if (
      [
        'CURRENT_LOGGEDIN_USER',
        'CURRENT_LOGGEDIN_TENANT',
        'PAGE_COLLECTION',
        'CURRENT_LOGGEDIN_USER_SETTINGS',
      ].includes(visWhenCollectionFrom) &&
      visibilityElem.hasAttribute('data-vis-condition')
    ) {
      visibilityElem.removeAttribute('data-vis-condition');
    }
  } else if (
    ((visEnvHide && visEnvHide.length) || visWhenUserStatus) &&
    visibilityElem.hasAttribute('data-vis-condition')
  ) {
    visibilityElem.removeAttribute('data-vis-condition');
  } else if (
    visConditionJson &&
    Object.keys(visConditionJson).length === 1 &&
    visThenCondition &&
    visibilityElem.hasAttribute('data-vis-condition')
  ) {
    visibilityElem.removeAttribute('data-vis-condition');
  }
}

export const multiTenantHandlePageElements = (pageComponentString, jsDom, permission) => {
  const pageComponentList = pageComponentString.split(':');
  const pageComponentId = pageComponentList[2];

  const jsDomPageElems = jsDom.window.document.querySelectorAll(`[id^=${pageComponentId}]`);
  if (jsDomPageElems && jsDomPageElems.length > 0) {
    jsDomPageElems.forEach((el) => {
      if (permission) {
        if (permission === 'Remove' || permission === 'Hide') {
          el.remove();
        } else if (permission === 'Disabled') {
          el.classList.add('disabled');
          el.setAttribute('disabled', true);
        } else if (permission === 'Read Only') {
          el.setAttribute('readonly', true);
        } else if (permission === 'Show') {
          el.classList.remove('d-none');
          el.classList.remove('hide');
          el.classList.remove('hidden');
          let elementStyleDisplayValue = el.style.display;
          el.style.display =
            elementStyleDisplayValue && elementStyleDisplayValue !== 'none'
              ? elementStyleDisplayValue
              : 'block';
          el.style.visibility = 'visible';
        }
      }
    });
  }
};
