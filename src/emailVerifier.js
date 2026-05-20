const dns = require('dns').promises;
const net = require('net');

const RESULT_CODES = {
  valid: 1,
  unknown: 3,
  invalid: 6,
};

const COMMON_DOMAINS = [
  'gmail.com',
  'yahoo.com',
  'hotmail.com',
  'outlook.com',
];

const COMMON_TYPOS = {
  'gmial.com': 'gmail.com',
  'yahooo.com': 'yahoo.com',
  'hotmial.com': 'hotmail.com',
  'outlok.com': 'outlook.com',
};

function createResult({
  email,
  result,
  subresult,
  domain = null,
  mxRecords = [],
  executiontime,
  error = null,
  timestamp,
  didyoumean = null,
}) {
  return {
    email,
    result,
    resultcode: RESULT_CODES[result],
    subresult,
    domain,
    mxRecords,
    executiontime,
    error,
    timestamp,
    didyoumean,
  };
}

function getDomain(email) {
  if (typeof email !== 'string') return null;
  const parts = email.split('@');
  return parts.length === 2 ? parts[1].toLowerCase() : null;
}

function isValidEmailSyntax(email) {
  if (typeof email !== 'string') return false;

  const trimmed = email.trim();
  if (!trimmed || trimmed !== email) return false;
  if (trimmed.length > 254) return false;
  if ((trimmed.match(/@/g) || []).length !== 1) return false;

  const [local, domain] = trimmed.split('@');
  if (!local || !domain) return false;
  if (local.length > 64) return false;
  if (domain.length > 253) return false;
  if (local.includes('..') || domain.includes('..')) return false;
  if (local.startsWith('.') || local.endsWith('.')) return false;
  if (domain.startsWith('-') || domain.endsWith('-')) return false;
  if (domain.startsWith('.') || domain.endsWith('.')) return false;
  if (!domain.includes('.')) return false;

  // Practical RFC-like regex for common valid business emails.
  const emailRegex = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;
  return emailRegex.test(trimmed);
}

function levenshteinDistance(a, b) {
  const s = String(a || '').toLowerCase();
  const t = String(b || '').toLowerCase();

  const dp = Array.from({ length: s.length + 1 }, () => Array(t.length + 1).fill(0));

  for (let i = 0; i <= s.length; i += 1) dp[i][0] = i;
  for (let j = 0; j <= t.length; j += 1) dp[0][j] = j;

  for (let i = 1; i <= s.length; i += 1) {
    for (let j = 1; j <= t.length; j += 1) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost,
      );
    }
  }

  return dp[s.length][t.length];
}

function getDidYouMean(email) {
  if (!isValidEmailSyntax(email)) return null;

  const [local, rawDomain] = email.split('@');
  const domain = rawDomain.toLowerCase();

  if (COMMON_TYPOS[domain]) {
    return `${local}@${COMMON_TYPOS[domain]}`;
  }

  let bestMatch = null;
  let bestDistance = Infinity;

  for (let i = 0; i < COMMON_DOMAINS.length; i += 1) {
    const candidate = COMMON_DOMAINS[i];
    const distance = levenshteinDistance(domain, candidate);

    if (distance <= 2 && distance < bestDistance && domain !== candidate) {
      bestDistance = distance;
      bestMatch = candidate;
    }
  }

  return bestMatch ? `${local}@${bestMatch}` : null;
}

async function resolveMxRecords(domain, resolver = dns.resolveMx) {
  const records = await resolver(domain);
  return records
    .sort((a, b) => a.priority - b.priority)
    .map((record) => record.exchange);
}

function normalizeSmtpStatus(statusCode, message) {
  if (statusCode >= 200 && statusCode < 300) {
    return { result: 'valid', subresult: 'mailbox_exists', error: null };
  }

  if (statusCode === 550 || statusCode === 551 || statusCode === 553) {
    return {
      result: 'invalid',
      subresult: 'mailbox_does_not_exist',
      error: message || `SMTP rejected recipient with code ${statusCode}`,
    };
  }

  if (statusCode === 450 || statusCode === 451 || statusCode === 452 || statusCode === 421) {
    return {
      result: 'unknown',
      subresult: statusCode === 450 ? 'greylisted' : 'temporary_error',
      error: message || `SMTP temporary error ${statusCode}`,
    };
  }

  return {
    result: 'unknown',
    subresult: 'smtp_unknown_response',
    error: message || `SMTP returned code ${statusCode}`,
  };
}

function readSmtpResponse(socket, timeoutMs) {
  return new Promise((resolve, reject) => {
    let buffer = '';
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('SMTP response timeout'));
    }, timeoutMs);

    function cleanup() {
      clearTimeout(timer);
      socket.off('data', onData);
      socket.off('error', onError);
    }

    function onError(err) {
      cleanup();
      reject(err);
    }

    function onData(chunk) {
      buffer += chunk.toString('utf8');
      const lines = buffer.split(/\r?\n/).filter(Boolean);
      if (!lines.length) return;

      const lastLine = lines[lines.length - 1];
      const match = lastLine.match(/^(\d{3})(\s|-)/);
      if (match && match[2] === ' ') {
        cleanup();
        resolve({ code: Number(match[1]), message: lines.join('\n') });
      }
    }

    socket.on('data', onData);
    socket.on('error', onError);
  });
}

async function sendCommand(socket, command, timeoutMs) {
  socket.write(`${command}\r\n`);
  return readSmtpResponse(socket, timeoutMs);
}

async function checkMailboxSMTP(email, mxHost, options = {}) {
  const timeoutMs = options.timeoutMs || 8000;
  const from = options.from || 'verify@example.com';
  const heloName = options.heloName || 'localhost';

  return new Promise((resolve) => {
    const socket = net.createConnection(25, mxHost);
    let finished = false;

    function finish(payload) {
      if (finished) return;
      finished = true;
      socket.destroy();
      resolve(payload);
    }

    socket.setTimeout(timeoutMs);

    socket.on('timeout', () => {
      finish({ statusCode: null, message: 'Connection timeout', subresult: 'connection_timeout' });
    });

    socket.on('error', (error) => {
      finish({ statusCode: null, message: error.message, subresult: 'connection_error' });
    });

    socket.on('connect', async () => {
      try {
        const greeting = await readSmtpResponse(socket, timeoutMs);
        if (greeting.code >= 400) {
          finish({ statusCode: greeting.code, message: greeting.message });
          return;
        }

        await sendCommand(socket, `EHLO ${heloName}`, timeoutMs);
        await sendCommand(socket, `MAIL FROM:<${from}>`, timeoutMs);
        const rcptResponse = await sendCommand(socket, `RCPT TO:<${email}>`, timeoutMs);
        await sendCommand(socket, 'QUIT', timeoutMs).catch(() => null);

        finish({ statusCode: rcptResponse.code, message: rcptResponse.message });
      } catch (error) {
        finish({ statusCode: null, message: error.message, subresult: 'connection_error' });
      }
    });
  });
}

async function verifyEmail(email, options = {}) {
  const startedAt = Date.now();
  const timestamp = new Date().toISOString();

  function secondsElapsed() {
    return Number(((Date.now() - startedAt) / 1000).toFixed(3));
  }

  if (!isValidEmailSyntax(email)) {
    return createResult({
      email,
      result: 'invalid',
      subresult: 'invalid_syntax',
      executiontime: secondsElapsed(),
      error: 'Invalid email syntax',
      timestamp,
    });
  }

  const normalizedEmail = email.trim();
  const domain = getDomain(normalizedEmail);
  const didyoumean = getDidYouMean(normalizedEmail);

  if (didyoumean) {
    return createResult({
      email: normalizedEmail,
      result: 'invalid',
      subresult: 'typo_detected',
      domain,
      executiontime: secondsElapsed(),
      error: `Possible domain typo. Did you mean ${didyoumean}?`,
      timestamp,
      didyoumean,
    });
  }

  let mxRecords = [];
  try {
    const resolver = options.resolveMx || dns.resolveMx;
    mxRecords = await resolveMxRecords(domain, resolver);
  } catch (error) {
    return createResult({
      email: normalizedEmail,
      result: 'invalid',
      subresult: 'mx_not_found',
      domain,
      mxRecords: [],
      executiontime: secondsElapsed(),
      error: error.message,
      timestamp,
      didyoumean: null,
    });
  }

  if (!mxRecords.length) {
    return createResult({
      email: normalizedEmail,
      result: 'invalid',
      subresult: 'mx_not_found',
      domain,
      mxRecords: [],
      executiontime: secondsElapsed(),
      error: 'No MX records found for domain',
      timestamp,
      didyoumean: null,
    });
  }

  try {
    const smtpChecker = options.smtpChecker || checkMailboxSMTP;
    const smtpResponse = await smtpChecker(normalizedEmail, mxRecords[0], options);

    if (smtpResponse.statusCode === null) {
      return createResult({
        email: normalizedEmail,
        result: 'unknown',
        subresult: smtpResponse.subresult || 'connection_error',
        domain,
        mxRecords,
        executiontime: secondsElapsed(),
        error: smtpResponse.message || 'SMTP connection failed',
        timestamp,
        didyoumean: null,
      });
    }

    const normalized = normalizeSmtpStatus(smtpResponse.statusCode, smtpResponse.message);
    return createResult({
      email: normalizedEmail,
      result: normalized.result,
      subresult: normalized.subresult,
      domain,
      mxRecords,
      executiontime: secondsElapsed(),
      error: normalized.error,
      timestamp,
      didyoumean: null,
    });
  } catch (error) {
    return createResult({
      email: normalizedEmail,
      result: 'unknown',
      subresult: 'connection_error',
      domain,
      mxRecords,
      executiontime: secondsElapsed(),
      error: error.message,
      timestamp,
      didyoumean: null,
    });
  }
}

module.exports = {
  verifyEmail,
  getDidYouMean,
  isValidEmailSyntax,
  levenshteinDistance,
  resolveMxRecords,
  normalizeSmtpStatus,
  checkMailboxSMTP,
  RESULT_CODES,
};
