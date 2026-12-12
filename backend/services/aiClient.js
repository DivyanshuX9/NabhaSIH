const axios = require('axios');
const { getAiServiceUrl, getAiRequestTimeoutMs } = require('../config/env');

class AiServiceError extends Error {
  constructor(message, { code, status, isUnavailable = false, details = null } = {}) {
    super(message);
    this.name = 'AiServiceError';
    this.code = code || 'AI_SERVICE_ERROR';
    this.status = status || 503;
    this.isUnavailable = Boolean(isUnavailable);
    this.details = details;
  }
}

function classifyAxiosError(error) {
  if (error instanceof AiServiceError) {
    return error;
  }

  if (error.response) {
    const status = error.response.status;
    const data = error.response.data;
    const detail =
      (data && (data.detail || data.message || data.error)) ||
      error.message ||
      `AI service responded with status ${status}`;

    if (status >= 400 && status < 500) {
      return new AiServiceError(
        typeof detail === 'string' ? detail : JSON.stringify(detail),
        {
          code: status === 404 ? 'AI_RESOURCE_NOT_FOUND' : 'AI_SERVICE_BAD_REQUEST',
          status,
          isUnavailable: false,
          details: data
        }
      );
    }

    return new AiServiceError(
      typeof detail === 'string' ? detail : `AI service error (${status})`,
      {
        code: 'AI_SERVICE_UNAVAILABLE',
        status: 503,
        isUnavailable: true,
        details: data
      }
    );
  }

  const isTimeout =
    error.code === 'ECONNABORTED' ||
    error.code === 'ETIMEDOUT' ||
    (typeof error.message === 'string' && error.message.toLowerCase().includes('timeout'));

  return new AiServiceError(
    isTimeout ? 'AI service request timed out' : `AI service unreachable: ${error.message}`,
    {
      code: isTimeout ? 'AI_SERVICE_TIMEOUT' : 'AI_SERVICE_UNAVAILABLE',
      status: 503,
      isUnavailable: true,
      details: { errorCode: error.code || null }
    }
  );
}

function shouldBypassProxy(baseUrl) {
  try {
    const { hostname } = new URL(baseUrl);
    return (
      hostname === '127.0.0.1' ||
      hostname === 'localhost' ||
      hostname === '::1' ||
      hostname === '[::1]' ||
      hostname.endsWith('.local')
    );
  } catch {
    return true;
  }
}

async function request(method, path, data = undefined, options = {}) {
  const baseUrl = options.baseUrl || getAiServiceUrl();
  const timeout = options.timeoutMs || getAiRequestTimeoutMs();

  try {
    const response = await axios({
      method,
      url: `${baseUrl}${path}`,
      data,
      timeout,
      ...(shouldBypassProxy(baseUrl) ? { proxy: false } : {}),
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {})
      }
    });
    return response.data;
  } catch (error) {
    throw classifyAxiosError(error);
  }
}

async function checkHealth(options = {}) {
  return request('GET', '/health', undefined, {
    timeoutMs: options.timeoutMs || Math.min(getAiRequestTimeoutMs(), 5000),
    ...options
  });
}

async function triage(payload, options = {}) {
  return request('POST', '/triage', payload, options);
}

async function extractAndMatchPrescription(payload, options = {}) {
  return request('POST', '/prescription/extract-and-match', payload, options);
}

async function getSoapBrief(payload, options = {}) {
  return request('POST', '/soap-brief', payload, options);
}

async function getEvalSummary(options = {}) {
  return request('GET', '/eval/summary', undefined, {
    timeoutMs: options.timeoutMs || Math.min(getAiRequestTimeoutMs(), 6000),
    ...options
  });
}

module.exports = {
  AiServiceError,
  classifyAxiosError,
  checkHealth,
  triage,
  extractAndMatchPrescription,
  getSoapBrief,
  getEvalSummary
};
