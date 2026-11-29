
const axios = require("axios");

// ============================================
// M-PESA PRODUCTION CONFIGURATION
// ============================================

const environment = String(
  process.env.MPESA_ENVIRONMENT || "sandbox"
).trim().toLowerCase();

const isProduction = environment === "production";

const BASE_URL = isProduction
  ? "https://api.safaricom.co.ke"
  : "https://sandbox.safaricom.co.ke";

const REQUEST_TIMEOUT = 30000;

// Token cache prevents unnecessary OAuth requests.
let cachedAccessToken = null;
let tokenExpiresAt = 0;
let tokenRequest = null;

// ============================================
// ENVIRONMENT VALIDATION
// ============================================

function getMpesaConfig() {
  const config = {
    consumerKey: process.env.MPESA_CONSUMER_KEY,
    consumerSecret: process.env.MPESA_CONSUMER_SECRET,
    shortcode: process.env.MPESA_SHORTCODE,
    passkey: process.env.MPESA_PASSKEY,
    callbackUrl: process.env.MPESA_CALLBACK_URL,
  };

  const missing = Object.entries(config)
    .filter(([, value]) => !value || !String(value).trim())
    .map(([key]) => key);

  if (missing.length > 0) {
    throw new Error(
      `Missing M-Pesa environment variables: ${missing.join(", ")}`
    );
  }

  if (
    isProduction &&
    !config.callbackUrl.startsWith("https://")
  ) {
    throw new Error(
      "Production M-Pesa callback URL must use HTTPS."
    );
  }

  return config;
}

// ============================================
// ERROR HANDLING
// ============================================

function handleMpesaError(error, operation) {
  const providerData = error.response?.data;

  console.error(`M-PESA ${operation} ERROR:`, {
    message: error.message,
    status: error.response?.status || null,
    providerCode:
      providerData?.errorCode ||
      providerData?.ResponseCode ||
      null,
    providerMessage:
      providerData?.errorMessage ||
      providerData?.ResponseDescription ||
      null,
  });

  const safeError = new Error(
    providerData?.errorMessage ||
    providerData?.ResponseDescription ||
    error.message ||
    `M-Pesa ${operation} failed.`
  );

  safeError.status = error.response?.status || 502;
  safeError.providerData = providerData || null;

  return safeError;
}

// ============================================
// KENYA TIMEZONE TIMESTAMP
// ============================================

function generateTimestamp() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Nairobi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date());

  const values = {};

  for (const part of parts) {
    if (part.type !== "literal") {
      values[part.type] = part.value;
    }
  }

  return (
    values.year +
    values.month +
    values.day +
    values.hour +
    values.minute +
    values.second
  );
}

// ============================================
// M-PESA PASSWORD GENERATION
// ============================================

function generatePassword(timestamp) {
  const { shortcode, passkey } = getMpesaConfig();

  return Buffer.from(
    `${shortcode}${passkey}${timestamp}`
  ).toString("base64");
}

// ============================================
// ACCESS TOKEN GENERATION
// ============================================

async function getAccessToken() {
  const now = Date.now();

  // Reuse a valid token.
  if (
    cachedAccessToken &&
    now < tokenExpiresAt
  ) {
    return cachedAccessToken;
  }

  // Prevent simultaneous requests generating multiple tokens.
  if (tokenRequest) {
    return tokenRequest;
  }

  tokenRequest = (async () => {
    try {
      const {
        consumerKey,
        consumerSecret,
      } = getMpesaConfig();

      const credentials = Buffer.from(
        `${consumerKey}:${consumerSecret}`
      ).toString("base64");

      const response = await axios.get(
        `${BASE_URL}/oauth/v1/generate?grant_type=client_credentials`,
        {
          headers: {
            Authorization: `Basic ${credentials}`,
          },
          timeout: REQUEST_TIMEOUT,
        }
      );

      const accessToken =
        response.data?.access_token;

      if (!accessToken) {
        throw new Error(
          "Safaricom did not return an access token."
        );
      }

      const expiresIn = Math.max(
        0,
        Number(response.data?.expires_in) || 3599
      );

      cachedAccessToken = accessToken;

      // Refresh 60 seconds before expiration.
      tokenExpiresAt =
        Date.now() +
        Math.max(0, expiresIn - 60) * 1000;

      return accessToken;
    } catch (error) {
      cachedAccessToken = null;
      tokenExpiresAt = 0;

      throw handleMpesaError(
        error,
        "AUTHENTICATION"
      );
    } finally {
      tokenRequest = null;
    }
  })();

  return tokenRequest;
}

// ============================================
// STK PUSH INITIATION
// ============================================

async function initiateSTKPush({
  phone,
  amount,
  accountReference,
  transactionDesc,
}) {
  try {
    const {
      shortcode,
      callbackUrl,
    } = getMpesaConfig();

    const accessToken = await getAccessToken();

    const timestamp = generateTimestamp();

    const password = generatePassword(timestamp);

    const phoneNumber = String(phone || "")
      .replace(/^\+/, "")
      .replace(/\s+/g, "");

    const donationAmount = Number(amount);

    if (!/^254(?:7|1)\d{8}$/.test(phoneNumber)) {
      throw new Error(
        "Invalid Kenyan M-Pesa phone number."
      );
    }

    if (
      !Number.isSafeInteger(donationAmount) ||
      donationAmount < 1
    ) {
      throw new Error(
        "Invalid M-Pesa transaction amount."
      );
    }

    if (
      !accountReference ||
      !transactionDesc
    ) {
      throw new Error(
        "M-Pesa account reference and transaction description are required."
      );
    }

    const payload = {
      BusinessShortCode: shortcode,
      Password: password,
      Timestamp: timestamp,
      TransactionType: "CustomerPayBillOnline",
      Amount: donationAmount,
      PartyA: phoneNumber,
      PartyB: shortcode,
      PhoneNumber: phoneNumber,
      CallBackURL: callbackUrl,
      AccountReference: String(accountReference),
      TransactionDesc: String(transactionDesc),
    };

    const response = await axios.post(
      `${BASE_URL}/mpesa/stkpush/v1/processrequest`,
      payload,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        timeout: REQUEST_TIMEOUT,
      }
    );

    if (
      response.data?.ResponseCode !== "0"
    ) {
      const error = new Error(
        response.data?.ResponseDescription ||
        "Safaricom did not accept the STK Push request."
      );

      error.response = {
        status: 502,
        data: response.data,
      };

      throw error;
    }

    console.log(
      "M-PESA STK PUSH ACCEPTED:",
      {
        merchantRequestId:
          response.data.MerchantRequestID,
        checkoutRequestId:
          response.data.CheckoutRequestID,
      }
    );

    return response.data;
  } catch (error) {
    throw handleMpesaError(
      error,
      "STK PUSH"
    );
  }
}

// ============================================
// STK PUSH QUERY
// ============================================

async function querySTKPush(checkoutRequestId) {
  try {
    const { shortcode } = getMpesaConfig();

    if (!checkoutRequestId) {
      throw new Error(
        "CheckoutRequestID is required."
      );
    }

    const accessToken = await getAccessToken();

    const timestamp = generateTimestamp();

    const password = generatePassword(timestamp);

    const response = await axios.post(
      `${BASE_URL}/mpesa/stkpushquery/v1/query`,
      {
        BusinessShortCode: shortcode,
        Password: password,
        Timestamp: timestamp,
        CheckoutRequestID: checkoutRequestId,
      },
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        timeout: REQUEST_TIMEOUT,
      }
    );

    return response.data;
  } catch (error) {
    throw handleMpesaError(
      error,
      "STK QUERY"
    );
  }
}

// ============================================
// EXPORTS - COMMONJS
// ============================================

module.exports = {
  getAccessToken,
  initiateSTKPush,
  querySTKPush,
  generateTimestamp,
};