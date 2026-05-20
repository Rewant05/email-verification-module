const express = require("express");
const cors = require("cors");
const { verifyEmail, getDidYouMean } = require("./src/emailVerifier");

const app = express();

app.use(cors());
app.use(express.json());

app.get("/", (req, res) => {
  res.send(`
    <h2>Email Verification Module is Live</h2>
    <p>Use POST /verify-email with JSON body:</p>
    <pre>{ "email": "user@example.com" }</pre>
  `);
});

app.post("/verify-email", async (req, res) => {
  try {
    const { email } = req.body;

    const result = await verifyEmail(email);

    res.json(result);
  } catch (error) {
    res.status(500).json({
      email: req.body?.email || null,
      result: "unknown",
      resultcode: 3,
      subresult: "server_error",
      error: error.message,
      timestamp: new Date().toISOString(),
    });
  }
});

app.get("/did-you-mean", (req, res) => {
  const email = req.query.email;

  res.json({
    email,
    didyoumean: getDidYouMean(email),
  });
});

const PORT = process.env.PORT || 5000;

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});