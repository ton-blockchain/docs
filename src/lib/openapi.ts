import { createOpenAPI } from 'fumadocs-openapi/server';
import { openapiInputs } from './openapi-inputs.mjs';

export const openapi = createOpenAPI({ input: openapiInputs });
