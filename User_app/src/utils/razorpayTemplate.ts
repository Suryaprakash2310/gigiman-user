import { Linking } from 'react-native';

export const handlePaymentShouldStartLoadWithRequest = (request: { url: string }) => {
  const { url } = request;
  if (!url) return true;

  // Standard web protocols
  if (
    url.startsWith('http://') ||
    url.startsWith('https://') ||
    url.startsWith('about:') ||
    url.startsWith('data:') ||
    url.startsWith('blob:')
  ) {
    return true;
  }

  // Handle external UPI and deep link schemes on iOS (iPhone) and Android
  if (
    url.startsWith('upi://') ||
    url.startsWith('gpay://') ||
    url.startsWith('phonepe://') ||
    url.startsWith('paytmmp://') ||
    url.startsWith('credpay://') ||
    url.startsWith('bhim://') ||
    url.startsWith('tez://') ||
    url.startsWith('intent://') ||
    url.startsWith('tel:') ||
    url.startsWith('mailto:')
  ) {
    Linking.canOpenURL(url)
      .then((supported) => {
        if (supported) {
          Linking.openURL(url).catch(() => {});
        } else {
          Linking.openURL(url).catch(() => {});
        }
      })
      .catch(() => {
        Linking.openURL(url).catch(() => {});
      });
    return false; // Prevent WebView from trying to load custom scheme as a web page
  }

  return true;
};

export const razorpayHTML = `
<!DOCTYPE html>
<html>
  <head>
    <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
    <meta http-equiv="Content-Security-Policy" content="default-src * 'unsafe-inline' 'unsafe-eval' data: blob: gap: https://ssl.gstatic.com; script-src * 'unsafe-inline' 'unsafe-eval' blob: https://checkout.razorpay.com https://*.razorpay.com; connect-src * https://api.razorpay.com https://*.razorpay.com wss:; frame-src * https://api.razorpay.com https://checkout.razorpay.com https://*.razorpay.com; style-src * 'unsafe-inline';">
    <script src="https://checkout.razorpay.com/v1/checkout.js"></script>
    <style>
      * { box-sizing: border-box; }
      body {
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        background-color: #f9fafb;
        color: #0a0a0a;
        margin: 0;
        padding: 20px;
        min-height: 100vh;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
      }
      .card {
        background: #ffffff;
        border-radius: 16px;
        padding: 24px;
        max-width: 420px;
        width: 100%;
        border: 1px solid #e5e7eb;
        box-shadow: 0 12px 28px -6px rgba(0, 0, 0, 0.12), 0 6px 12px -6px rgba(0, 0, 0, 0.06);
      }
      .header-badge {
        display: inline-flex;
        align-items: center;
        background: #ecfdf5;
        color: #059669;
        border: 1px solid #a7f3d0;
        font-size: 12px;
        font-weight: 700;
        padding: 4px 10px;
        border-radius: 20px;
        margin-bottom: 12px;
      }
      h2 { color: #0a0a0a; margin: 0 0 4px 0; font-size: 20px; }
      .service-title { color: #525252; font-size: 14px; margin-bottom: 20px; }
      
      .breakdown-box {
        background: #f9fafb;
        border-radius: 12px;
        padding: 16px;
        margin-bottom: 20px;
        border: 1px solid #e5e7eb;
      }
      .breakdown-row {
        display: flex;
        justify-content: space-between;
        align-items: center;
        margin-bottom: 10px;
        font-size: 14px;
        color: #404040;
      }
      .breakdown-row.discount {
        color: #16a34a;
        font-weight: 600;
      }
      .divider {
        height: 1px;
        background: #e5e7eb;
        margin: 12px 0;
      }
      .breakdown-row.total {
        margin-bottom: 0;
        font-size: 15px;
        font-weight: 700;
        color: #0a0a0a;
      }
      .total-amount {
        color: #059669;
        font-size: 20px;
        font-weight: 800;
      }
      
      button {
        background-color: #059669;
        color: #ffffff;
        border: none;
        padding: 14px 24px;
        font-size: 16px;
        font-weight: 700;
        border-radius: 10px;
        cursor: pointer;
        width: 100%;
        transition: background-color 0.2s;
        box-shadow: 0 4px 10px -2px rgba(5, 150, 105, 0.28);
      }
      button:hover { background-color: #047857; }
      .loader {
        border: 3px solid #e5e7eb;
        border-top: 3px solid #059669;
        border-radius: 50%;
        width: 28px;
        height: 28px;
        animation: spin 1s linear infinite;
        margin: 16px auto;
        display: none;
      }
      @keyframes spin {
        0% { transform: rotate(0deg); }
        100% { transform: rotate(360deg); }
      }
      .security-note {
        margin-top: 16px;
        font-size: 12px;
        color: #737373;
        text-align: center;
      }
    </style>
  </head>
  <body>
    <div class="card">
      <div class="header-badge">🛡️ 100% Secure Checkout</div>
      <h2>Payment Summary</h2>
      <div class="service-title">__SERVICE_NAME__</div>

      <div class="breakdown-box">
        <div class="breakdown-row" __PRICE_BREAKDOWN_STYLE__>
          <span>Item Total</span>
          <span>₹__ITEM_TOTAL__</span>
        </div>
        __DISCOUNT_ROW__
        <div class="breakdown-row" __PRICE_BREAKDOWN_STYLE__>
          <span>Convenience Fee</span>
          <span>₹__CONVENIENCE_FEE__</span>
        </div>
        <div class="divider" __PRICE_BREAKDOWN_STYLE__></div>
        <div class="breakdown-row total">
          <span>__TOTAL_LABEL__</span>
          <span class="total-amount">₹__AMOUNT_RUPEES__</span>
        </div>
        __REMAINING_ROW__
      </div>

      <button id="pay-btn" type="button">Pay ₹__AMOUNT_RUPEES__ via Razorpay</button>
      <div id="loader" class="loader"></div>
      <div id="load-error" style="display:none; color:#dc2626; font-size:13px; text-align:center; margin-top:10px;"></div>
      
      <div class="security-note">
        Click above to complete your payment securely.
      </div>
    </div>

    <script>
      var options = {
        key: "__JS_KEY__",
        amount: Number("__AMOUNT__") || 0,
        currency: "__JS_CURRENCY__",
        name: "Gigiman",
        description: "__JS_DESCRIPTION__",
        order_id: "__JS_ORDER_ID__",

        prefill: {
          name: "__JS_PREFILL_NAME__",
          email: "__JS_PREFILL_EMAIL__",
          contact: "__JS_PREFILL_CONTACT__"
        },
        notes: {
          service: "__JS_SERVICE_NAME__",
          convenience_fee: "₹__JS_CONVENIENCE_FEE__"
        },

        handler: function (response) {
          try {
            document.getElementById('pay-btn').style.display = 'none';
            document.getElementById('loader').style.display = 'block';
            var rn = window.ReactNativeWebView || (window.parent && window.parent.ReactNativeWebView);
            if (rn && rn.postMessage) {
              rn.postMessage(JSON.stringify({
                success: true,
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_order_id: response.razorpay_order_id,
                razorpay_signature: response.razorpay_signature
              }));
            }
          } catch (err) {
            console.error("Handler postMessage error:", err);
          }
        },

        modal: {
          backdropclose: false,
          escape: false,
          handleback: true,
          confirm_close: true,
          ondismiss: function () {
            try {
              document.getElementById('loader').style.display = 'none';
              document.getElementById('pay-btn').style.display = 'block';
              var rn = window.ReactNativeWebView || (window.parent && window.parent.ReactNativeWebView);
              if (rn && rn.postMessage) {
                rn.postMessage(JSON.stringify({
                  success: false,
                  reason: "dismissed"
                }));
              }
            } catch (err) {
              console.error("Dismiss postMessage error:", err);
            }
          }
        },
        theme: {
          color: "#059669"
        }
      };

      var razorpayLoadAttempts = 0;

      function postPaymentFailure(reason) {
        try {
          var rn = window.ReactNativeWebView || (window.parent && window.parent.ReactNativeWebView);
          if (rn && rn.postMessage) {
            rn.postMessage(JSON.stringify({
              success: false,
              reason: reason || "payment_failed"
            }));
          }
        } catch (err) {
          console.error("Failed postMessage error:", err);
        }
      }

      function startPayment() {
        var payBtn = document.getElementById('pay-btn');
        var loader = document.getElementById('loader');
        var errBox = document.getElementById('load-error');
        if (errBox) {
          errBox.style.display = 'none';
          errBox.textContent = '';
        }

        if (!options.key || !options.order_id || !(options.amount > 0)) {
          if (loader) loader.style.display = 'none';
          if (payBtn) payBtn.style.display = 'block';
          if (errBox) {
            errBox.textContent = 'Invalid payment order details. Please close and try again.';
            errBox.style.display = 'block';
          }
          postPaymentFailure('Invalid payment order details');
          return;
        }

        if (typeof Razorpay === 'undefined') {
          razorpayLoadAttempts += 1;
          if (razorpayLoadAttempts > 40) {
            if (loader) loader.style.display = 'none';
            if (payBtn) {
              payBtn.textContent = 'Retry Payment via Razorpay';
              payBtn.style.display = 'block';
            }
            if (errBox) {
              errBox.textContent = 'Payment gateway is taking longer than expected. Tap above to retry.';
              errBox.style.display = 'block';
            }
            return;
          }
          if (payBtn) payBtn.style.display = 'none';
          if (loader) loader.style.display = 'block';
          setTimeout(startPayment, 250);
          return;
        }
        try {
          razorpayLoadAttempts = 0;
          var rzp = new Razorpay(options);
          rzp.on('payment.failed', function (resp) {
            postPaymentFailure(resp.error ? resp.error.description : "payment_failed");
          });
          rzp.open();
        } catch (e) {
          if (loader) loader.style.display = 'none';
          if (payBtn) payBtn.style.display = 'block';
          if (errBox) {
            errBox.textContent = "Error opening payment window: " + e.message;
            errBox.style.display = 'block';
          }
        }
      }

      document.getElementById('pay-btn').onclick = function() {
        razorpayLoadAttempts = 0;
        startPayment();
      };

      // Auto-trigger on page load
      if (document.readyState === 'complete' || document.readyState === 'interactive') {
        setTimeout(startPayment, 150);
      } else {
        window.addEventListener('DOMContentLoaded', function() {
          setTimeout(startPayment, 150);
        });
      }
    </script>
  </body>
</html>
`;
