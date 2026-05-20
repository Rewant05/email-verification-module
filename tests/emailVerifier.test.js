const {
  verifyEmail,
  getDidYouMean,
  isValidEmailSyntax,
  levenshteinDistance,
  normalizeSmtpStatus,
} = require('../src/emailVerifier');

const mockResolveMx = async () => [
  { exchange: 'mx2.example.com', priority: 20 },
  { exchange: 'mx1.example.com', priority: 10 },
];

describe('Email syntax validation', () => {
  test('valid standard email passes', () => {
    expect(isValidEmailSyntax('user@example.com')).toBe(true);
  });

  test('valid email with plus tag passes', () => {
    expect(isValidEmailSyntax('user.name+tag@gmail.com')).toBe(true);
  });

  test('missing @ is rejected', async () => {
    const result = await verifyEmail('userexample.com');
    expect(result.result).toBe('invalid');
    expect(result.resultcode).toBe(6);
    expect(result.subresult).toBe('invalid_syntax');
  });

  test('multiple @ symbols are rejected', async () => {
    const result = await verifyEmail('user@@example.com');
    expect(result.result).toBe('invalid');
    expect(result.subresult).toBe('invalid_syntax');
  });

  test('double dots in local part are rejected', async () => {
    const result = await verifyEmail('first..last@example.com');
    expect(result.result).toBe('invalid');
    expect(result.subresult).toBe('invalid_syntax');
  });

  test('double dots in domain are rejected', async () => {
    const result = await verifyEmail('user@example..com');
    expect(result.result).toBe('invalid');
    expect(result.subresult).toBe('invalid_syntax');
  });

  test('domain without dot is rejected', async () => {
    const result = await verifyEmail('user@localhost');
    expect(result.result).toBe('invalid');
    expect(result.subresult).toBe('invalid_syntax');
  });
});

describe('Did you mean typo detection', () => {
  test('gmial.com suggests gmail.com', () => {
    expect(getDidYouMean('user@gmial.com')).toBe('user@gmail.com');
  });

  test('yahooo.com suggests yahoo.com', () => {
    expect(getDidYouMean('person@yahooo.com')).toBe('person@yahoo.com');
  });

  test('hotmial.com suggests hotmail.com', () => {
    expect(getDidYouMean('person@hotmial.com')).toBe('person@hotmail.com');
  });

  test('outlok.com suggests outlook.com', () => {
    expect(getDidYouMean('person@outlok.com')).toBe('person@outlook.com');
  });

  test('typo detected result becomes invalid', async () => {
    const result = await verifyEmail('user@gmial.com');
    expect(result.result).toBe('invalid');
    expect(result.subresult).toBe('typo_detected');
    expect(result.didyoumean).toBe('user@gmail.com');
  });

  test('Levenshtein distance supports fuzzy matching', () => {
    expect(levenshteinDistance('gmial.com', 'gmail.com')).toBeLessThanOrEqual(2);
  });
});

describe('DNS and SMTP verification', () => {
  test('MX records are sorted and successful RCPT returns valid', async () => {
    const result = await verifyEmail('user@example.com', {
      resolveMx: mockResolveMx,
      smtpChecker: async () => ({ statusCode: 250, message: '250 OK' }),
    });

    expect(result.result).toBe('valid');
    expect(result.resultcode).toBe(1);
    expect(result.subresult).toBe('mailbox_exists');
    expect(result.mxRecords).toEqual(['mx1.example.com', 'mx2.example.com']);
  });

  test('550 SMTP error returns invalid mailbox_does_not_exist', async () => {
    const result = await verifyEmail('missing@example.com', {
      resolveMx: mockResolveMx,
      smtpChecker: async () => ({ statusCode: 550, message: '550 mailbox unavailable' }),
    });

    expect(result.result).toBe('invalid');
    expect(result.resultcode).toBe(6);
    expect(result.subresult).toBe('mailbox_does_not_exist');
  });

  test('450 SMTP error returns unknown greylisted', async () => {
    const result = await verifyEmail('grey@example.com', {
      resolveMx: mockResolveMx,
      smtpChecker: async () => ({ statusCode: 450, message: '450 try again later' }),
    });

    expect(result.result).toBe('unknown');
    expect(result.resultcode).toBe(3);
    expect(result.subresult).toBe('greylisted');
  });

  test('connection timeout returns unknown', async () => {
    const result = await verifyEmail('timeout@example.com', {
      resolveMx: mockResolveMx,
      smtpChecker: async () => ({ statusCode: null, message: 'Connection timeout', subresult: 'connection_timeout' }),
    });

    expect(result.result).toBe('unknown');
    expect(result.resultcode).toBe(3);
    expect(result.subresult).toBe('connection_timeout');
  });

  test('connection error returns unknown', async () => {
    const result = await verifyEmail('error@example.com', {
      resolveMx: mockResolveMx,
      smtpChecker: async () => { throw new Error('Network failed'); },
    });

    expect(result.result).toBe('unknown');
    expect(result.subresult).toBe('connection_error');
  });

  test('missing MX records returns invalid', async () => {
    const result = await verifyEmail('user@nomx-example.com', {
      resolveMx: async () => [],
    });

    expect(result.result).toBe('invalid');
    expect(result.subresult).toBe('mx_not_found');
  });

  test('DNS lookup failure returns invalid mx_not_found', async () => {
    const result = await verifyEmail('user@bad-domain.com', {
      resolveMx: async () => { throw new Error('ENOTFOUND'); },
    });

    expect(result.result).toBe('invalid');
    expect(result.subresult).toBe('mx_not_found');
    expect(result.error).toBe('ENOTFOUND');
  });

  test('unknown SMTP response maps to unknown', () => {
    const mapped = normalizeSmtpStatus(554, '554 transaction failed');
    expect(mapped.result).toBe('unknown');
    expect(mapped.subresult).toBe('smtp_unknown_response');
  });
});

describe('Edge cases', () => {
  test('empty string is handled', async () => {
    const result = await verifyEmail('');
    expect(result.result).toBe('invalid');
    expect(result.subresult).toBe('invalid_syntax');
  });

  test('null is handled', async () => {
    const result = await verifyEmail(null);
    expect(result.result).toBe('invalid');
    expect(result.subresult).toBe('invalid_syntax');
  });

  test('undefined is handled', async () => {
    const result = await verifyEmail(undefined);
    expect(result.result).toBe('invalid');
    expect(result.subresult).toBe('invalid_syntax');
  });

  test('very long email is rejected', async () => {
    const local = 'a'.repeat(65);
    const result = await verifyEmail(`${local}@example.com`);
    expect(result.result).toBe('invalid');
    expect(result.subresult).toBe('invalid_syntax');
  });

  test('result object contains required metadata fields', async () => {
    const result = await verifyEmail('user@example.com', {
      resolveMx: mockResolveMx,
      smtpChecker: async () => ({ statusCode: 250, message: '250 OK' }),
    });

    expect(result).toHaveProperty('email', 'user@example.com');
    expect(result).toHaveProperty('domain', 'example.com');
    expect(result).toHaveProperty('mxRecords');
    expect(result).toHaveProperty('executiontime');
    expect(result).toHaveProperty('timestamp');
    expect(result).toHaveProperty('error');
    expect(result).toHaveProperty('didyoumean');
  });
});
