import {
  eStatementAnalysisService,
  iprsKenyaService,
  kraPinCheckerService,
  metropolCreditReportService,
} from './spinMobile.service';

export const iprsKenya = async (req, res, next) => {
  try {
    const { db, projectId, enableAuditTrail, environment, body, user, tenant, subTenant, headers } =
      req;
    const { collection, identifierField, itemId, iprsReferenceField } = body;
    const iprsResponse = await iprsKenyaService(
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
    );
    return res.status(iprsResponse.code).send(iprsResponse);
  } catch (error) {
    console.error('Error in iprsKenya:', error);
    next(error);
  }
};

export const metropolCreditReport = async (req, res, next) => {
  try {
    const { db, projectId, enableAuditTrail, environment, body, user, tenant, subTenant, headers } =
      req;
    const {
      collection,
      identifierField,
      itemId,
      loanAmountField,
      reportType,
      metropolCreditReportReferenceField,
    } = body;
    const metropolResponse = await metropolCreditReportService(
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
    );
    return res.status(metropolResponse.code).send(metropolResponse);
  } catch (error) {
    console.error('Error in metropolCreditReport:', error);
    next(error);
  }
};

export const kraPinChecker = async (req, res, next) => {
  try {
    const { db, projectId, enableAuditTrail, environment, body, user, tenant, subTenant, headers } =
      req;
    const { collection, identifierField, itemId, kraReferenceField } = body;
    const kraPinCheckerResponse = await kraPinCheckerService(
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
    );
    return res.status(kraPinCheckerResponse.code).send(kraPinCheckerResponse);
  } catch (error) {
    console.error('Error in kraPinChecker:', error);
    next(error);
  }
};

export const eStatementAnalysis = async (req, res, next) => {
  try {
    const { db, projectId, enableAuditTrail, environment, body, user, tenant, subTenant, headers } =
      req;
    const {
      collection,
      statementField,
      statementType,
      bankField,
      decrypterField,
      itemId,
      eStatementReferenceField,
    } = body;
    const eStatementAnalysisResponse = await eStatementAnalysisService(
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
    );
    return res.status(eStatementAnalysisResponse.code).send(eStatementAnalysisResponse);
  } catch (error) {
    console.error('Error in eStatementAnalysis:', error);
    next(error);
  }
};
