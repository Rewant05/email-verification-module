# Email Verification Module

This project is a Node.js-based email verification module built for the MERN assignment.  
It checks whether an email address is properly formatted, verifies the domain using MX records, and then attempts SMTP-based mailbox verification using the `RCPT TO` command.

Along with verification, it also includes a small typo suggestion feature like `gmial.com -> gmail.com`, and a complete Jest test suite.

## What This Project Does

The module performs the following checks:

- Validates the email format before doing any network operation
- Looks up MX records of the email domain
- Connects to the mail server using SMTP
- Uses the `RCPT TO` command to check mailbox availability
- Handles SMTP errors and timeout cases properly
- Returns a structured result for every email
- Suggests corrections for common domain typos
- Includes Jest tests for syntax validation, SMTP responses, and edge cases

## Folder Structure

```txt
email-verification-module/
├── src/
│   └── emailVerifier.js
├── tests/
│   └── emailVerifier.test.js
├── example.js
├── package.json
└── README.md