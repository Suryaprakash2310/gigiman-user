export interface RazorpayInjectParams {
  htmlTemplate: string;
  keyId: string;
  amountPaise: number;
  orderId: string;
  currency?: 'INR';
  serverTotalOnly?: boolean;
  serviceName?: string;
  itemTotal?: number;
  convenienceFee?: number;
  discountAmount?: number;
  paymentType?: 'FULL' | 'ADVANCE';
  prefillName?: string;
  prefillEmail?: string;
  prefillContact?: string;
  description?: string;
}

const escapeHtml = (value: unknown): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const escapeJsString = (value: unknown): string =>
  String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/'/g, "\\'")
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
    .replace(/</g, '\\x3C')
    .replace(/>/g, '\\x3E');

const normalizePhone = (value?: string): string => {
  if (!value) return '';
  const trimmed = String(value).trim();
  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  return hasPlus && digits ? `+${digits}` : digits;
};

export const injectRazorpayData = (params: RazorpayInjectParams) => {
  const amountPaise = Math.max(0, Math.round(Number(params.amountPaise) || 0));
  const amountRupees = (amountPaise / 100).toFixed(2);
  const convenienceFee = Math.max(0, Number(params.convenienceFee) || 0);
  const itemTotal = params.itemTotal ?? Math.round(amountPaise / 100 - convenienceFee);
  
  const discountRow = (params.discountAmount && params.discountAmount > 0)
    ? `<div class="breakdown-row discount"><span>Discount</span><span>-₹${params.discountAmount}</span></div>`
    : '';

  const isAdvance = params.paymentType === 'ADVANCE';
  const totalLabel = isAdvance ? 'Advance to Pay (18% + Fee)' : 'Total to Pay Now';
  
  const remainingRow = isAdvance
    ? `<div class="breakdown-row" style="margin-top: 8px; font-size: 13px; color: #64748b;">
        <span>Remaining Balance (after service)</span>
        <span style="font-weight: 600; color: #0f172a;">₹${Math.max(0, Math.round((itemTotal - (params.discountAmount || 0)) * 0.82))}</span>
       </div>`
    : '';

  const serviceName = params.serviceName || "Service Booking";
  const description = params.description || `Item: ₹${itemTotal}${convenienceFee ? ` + Fee: ₹${convenienceFee}` : ''}`;
  const currency = params.currency || 'INR';
  const prefillName = params.prefillName || "";
  const prefillEmail = params.prefillEmail || "";
  const prefillContact = normalizePhone(params.prefillContact);

  return params.htmlTemplate
    .replace(/__JS_KEY__/g, escapeJsString(params.keyId))
    .replace(/__JS_CURRENCY__/g, escapeJsString(currency))
    .replace(/__JS_DESCRIPTION__/g, escapeJsString(description))
    .replace(/__JS_ORDER_ID__/g, escapeJsString(params.orderId))
    .replace(/__JS_PREFILL_NAME__/g, escapeJsString(prefillName))
    .replace(/__JS_PREFILL_EMAIL__/g, escapeJsString(prefillEmail))
    .replace(/__JS_PREFILL_CONTACT__/g, escapeJsString(prefillContact))
    .replace(/__JS_SERVICE_NAME__/g, escapeJsString(serviceName))
    .replace(/__JS_CONVENIENCE_FEE__/g, escapeJsString(convenienceFee))
    .replace(/__KEY__/g, escapeHtml(params.keyId))
    .replace(/__AMOUNT__/g, String(amountPaise))
    .replace(/__AMOUNT_RUPEES__/g, amountRupees)
    .replace(/__ORDER_ID__/g, escapeHtml(params.orderId))
    .replace(/__PRICE_BREAKDOWN_STYLE__/g, params.serverTotalOnly ? 'style="display:none"' : '')
    .replace(/__CURRENCY__/g, escapeHtml(currency))
    .replace(/__SERVICE_NAME__/g, escapeHtml(serviceName))
    .replace(/__ITEM_TOTAL__/g, String(itemTotal))
    .replace(/__CONVENIENCE_FEE__/g, String(convenienceFee))
    .replace(/__DISCOUNT_ROW__/g, discountRow)
    .replace(/__TOTAL_LABEL__/g, escapeHtml(totalLabel))
    .replace(/__REMAINING_ROW__/g, remainingRow)
    .replace(/__DESCRIPTION__/g, escapeHtml(description))
    .replace(/__PREFILL_NAME__/g, escapeHtml(prefillName))
    .replace(/__PREFILL_EMAIL__/g, escapeHtml(prefillEmail))
    .replace(/__PREFILL_CONTACT__/g, escapeHtml(prefillContact));
};
