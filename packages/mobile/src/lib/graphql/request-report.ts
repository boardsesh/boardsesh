import type { ReleaseContextInput } from '@boardsesh/shared-schema';

type ReportInputType = 'SubmitAppFeedbackInput' | 'SubmitQaVerdictInput' | 'ReportClimbInput' | 'ReportSprayWallInput';

type ReportInput = { releaseContext?: ReleaseContextInput | null; context?: object | null };
type OptionalReportField = 'releaseContext' | 'diagnostics';

function rejectedFields(error: unknown, inputType: ReportInputType, input: ReportInput) {
  const rejected = new Set<OptionalReportField>();
  if (error === null || typeof error !== 'object') {
    return false;
  }
  const response = (error as Record<string, unknown>).response;
  if (response === null || typeof response !== 'object') {
    return false;
  }
  const responseRecord = response as Record<string, unknown>;
  if (responseRecord.data != null) {
    return false;
  }
  if (responseRecord.status !== undefined && responseRecord.status !== 200 && responseRecord.status !== 400) {
    return false;
  }
  const errors = responseRecord.errors;
  if (!Array.isArray(errors) || errors.length === 0) {
    return false;
  }
  const releaseClause = `Field "releaseContext" is not defined by type "${inputType}".`;
  const diagnosticsClause = 'Field "diagnostics" is not defined by type "FeedbackContextInput".';
  const onlyOptionalFields = errors.every((graphqlError: unknown) => {
    if (graphqlError === null || typeof graphqlError !== 'object') {
      return false;
    }
    const errorRecord = graphqlError as Record<string, unknown>;
    if (errorRecord.path !== undefined) {
      return false;
    }
    const extensions = errorRecord.extensions;
    if (extensions !== null && typeof extensions === 'object') {
      const code = (extensions as Record<string, unknown>).code;
      if (code !== undefined && code !== 'BAD_USER_INPUT' && code !== 'GRAPHQL_VALIDATION_FAILED') {
        return false;
      }
    }
    const message = errorRecord.message;
    const matches = (clause: string) =>
      typeof message === 'string' &&
      (message === clause ||
        (message.startsWith('Variable "$input" got invalid value ') && message.endsWith(`; ${clause}`)));
    if (Object.hasOwn(input, 'releaseContext') && matches(releaseClause)) {
      rejected.add('releaseContext');
      return true;
    }
    if (
      inputType === 'SubmitAppFeedbackInput' &&
      input.context &&
      Object.hasOwn(input.context, 'diagnostics') &&
      matches(diagnosticsClause)
    ) {
      rejected.add('diagnostics');
      return true;
    }
    return false;
  });
  return onlyOptionalFields ? rejected : false;
}

/** Preview bundles can precede the backend schema; an input-coercion failure executes no resolver. */
export async function requestReport<Response, Variables extends { input: ReportInput }>(
  request: (variables: Variables) => Promise<Response>,
  variables: Variables,
  inputType: ReportInputType,
): Promise<Response> {
  try {
    return await request(variables);
  } catch (error) {
    const rejected = rejectedFields(error, inputType, variables.input);
    if (!rejected) {
      throw error;
    }
    const fallbackVariables: Variables = { ...variables, input: { ...variables.input } };
    if (rejected.has('releaseContext')) {
      delete fallbackVariables.input.releaseContext;
    }
    if (rejected.has('diagnostics')) {
      const context: { diagnostics?: unknown } = { ...variables.input.context };
      delete context.diagnostics;
      fallbackVariables.input.context = context;
    }
    // A single retry, outside the catch: any error here is returned to the user.
    return request(fallbackVariables);
  }
}
