import {
  PRODUCTION_ORIGIN,
  SURVEY_SENDS_PATH,
  SURVEY_SEND_FIELDS,
  buildSurveySendPayload,
  classifyAuthFailure,
  classifySurveySendFailure,
  resolveBaseUrl,
} from '../../src/core/index.js';
import type {
  SurveySendErrorBody,
  SurveySendInput,
} from '../../src/core/index.js';
import { NodeConnectionTypes } from 'n8n-workflow';
import { NodeApiError } from 'n8n-workflow';
import type {
  IDataObject,
  IExecuteFunctions,
  IHttpRequestOptions,
  INodeExecutionData,
  INodeType,
  INodeTypeDescription,
  INodeProperties,
} from 'n8n-workflow';

export const N8N_RETRY_SUFFIX =
  'Re-running this node with the same external event ID is safe and will not create a duplicate survey.';

// Shape of a full response from httpRequestWithAuthentication with
// returnFullResponse and ignoreHttpStatusErrors both set.
interface SurveySendResponse {
  statusCode: number;
  body: IDataObject;
  headers: Record<string, string>;
}

export class GetMyOpinion implements INodeType {
  description: INodeTypeDescription = {
    name: 'getMyOpinion',
    displayName: 'GetMyOpinion',
    documentationUrl:
      'https://github.com/GetMyOpinion/n8n-nodes-getmyopinion#readme',
    subtitle: 'Send Survey',
    icon: 'file:getmyopinion.svg',
    group: ['transform'],
    usableAsTool: true,
    version: 1,
    description:
      'Sends a GetMyOpinion satisfaction survey invitation for a completed service.',
    defaults: {},
    inputs: [NodeConnectionTypes.Main],
    outputs: [NodeConnectionTypes.Main],
    credentials: [{ name: 'getMyOpinionApi', required: true }],
    properties: SURVEY_SEND_FIELDS.map(
      (field): INodeProperties => ({
        name: field.key,
        displayName: field.label,
        type: 'string',
        required: field.required,
        description: field.helpText,
        default: '',
      }),
    ),
  };

  async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
    const items = this.getInputData();
    const baseUrl = resolveBaseUrl({ defaultOrigin: PRODUCTION_ORIGIN });
    const results: INodeExecutionData[] = [];

    for (let itemIndex = 0; itemIndex < items.length; itemIndex++) {
      const input: SurveySendInput = {
        firstName: this.getNodeParameter('firstName', itemIndex) as string,
        lastName: this.getNodeParameter('lastName', itemIndex) as string,
        email: this.getNodeParameter('email', itemIndex) as string | undefined,
        phone: this.getNodeParameter('phone', itemIndex) as string | undefined,
        serviceCode: this.getNodeParameter('serviceCode', itemIndex) as string,
        serviceDate: this.getNodeParameter('serviceDate', itemIndex) as string,
        externalEventId: this.getNodeParameter(
          'externalEventId',
          itemIndex,
        ) as string,
      };

      const request: IHttpRequestOptions = {
        method: 'POST',
        url: baseUrl + SURVEY_SENDS_PATH,
        body: JSON.stringify(buildSurveySendPayload(input)),
        disableFollowRedirect: true,
        ignoreHttpStatusErrors: true,
        returnFullResponse: true,
      };

      const response = (await this.helpers.httpRequestWithAuthentication.call(
        this,
        'getMyOpinionApi',
        request,
      )) as SurveySendResponse;

      const { statusCode } = response;

      if (statusCode < 300) {
        results.push({ json: response.body, pairedItem: { item: itemIndex } });
        continue;
      }

      if (statusCode === 401) {
        const { message } = classifyAuthFailure(
          response.body as SurveySendErrorBody,
        );

        throw new NodeApiError(
          this.getNode(),
          { statusCode },
          { message, httpCode: String(statusCode) },
        );
      }

      const failure = classifySurveySendFailure(
        statusCode,
        response.body as SurveySendErrorBody,
        response.headers['retry-after'] ?? null,
        N8N_RETRY_SUFFIX,
      );

      throw new NodeApiError(
        this.getNode(),
        { statusCode },
        {
          message: failure.message,
          httpCode: String(statusCode),
          description:
            failure.kind === 'retry'
              ? 'Transient — Retry On Fail re-runs safely'
              : failure.code,
        },
      );
    }

    return [results];
  }
}
