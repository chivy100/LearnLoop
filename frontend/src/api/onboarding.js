import { apiClient } from './client.js';
import { createOnboardingApi } from './onboarding-api-core.js';
import { localizeContent } from '../i18n/server-content.js';

const api = createOnboardingApi(apiClient);
const localized = (call) => (...args) => call(...args).then((data) => localizeContent(data));

export const onboardingApi = Object.freeze({
  ...api,
  active: localized(api.active),
  update: localized(api.update),
});
