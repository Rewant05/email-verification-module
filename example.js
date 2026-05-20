const { verifyEmail } = require('./src/emailVerifier');

async function main() {
  const email = process.argv[2] || 'user@gmail.com';
  const result = await verifyEmail(email, {
    timeoutMs: 5000,
    from: 'verify@example.com',
    heloName: 'example.com',
  });

  console.log(JSON.stringify(result, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
