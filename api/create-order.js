import { PRICES } from './_prices.js';

const PP_ENV = process.env.PAYPAL_ENV || 'sandbox';
const PP_BASE = PP_ENV === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';

async function getAccessToken() {
  const creds = Buffer.from(`${process.env.PAYPAL_CLIENT_ID}:${process.env.PAYPAL_SECRET}`).toString('base64');
  const resp = await fetch(`${PP_BASE}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${creds}`,
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: 'grant_type=client_credentials'
  });
  if (!resp.ok) throw new Error('Failed to get PayPal token');
  const data = await resp.json();
  return data.access_token;
}

/** Create the Order node in Drupal JSON:API */
async function createDrupalOrder({
  drupalBase,
  apiUser,
  apiPass,
  cartId,
  paymentId,
  currency = 'GBP',
  amountMinor,
  items,
  address,
  status = 'paid',
  userUuid // optional — if present, links the order to the user
}) {
  if (!drupalBase || !apiUser || !apiPass) {
    throw new Error('Missing Drupal env: DRUPAL_BASE_URL, DRUPAL_ADMIN_USER, DRUPAL_ADMIN_PASS');
  }
  const auth = 'Basic ' + Buffer.from(`${apiUser}:${apiPass}`).toString('base64');

  const payload = {
    data: {
      type: 'node--order',
      attributes: {
        title: `Order | PayPal ${paymentId} | ${currency} ${(amountMinor / 100).toFixed(2)}`,
        field_cart_id: cartId,
        field_payment_id: paymentId,
        field_currency: currency,
        field_amount_total: amountMinor,                        // integer (pence)
        field_order_items: JSON.stringify(items || []),         // Text (long) as JSON string
        field_address_json: JSON.stringify(address || {}),      // Text (long) as JSON string
        field_status: status,
        field_notes: ''
      },
      ...(userUuid
        ? {
            relationships: {
              field_user_name: {
                data: { type: 'user--user', id: userUuid }
              }
            }
          }
        : {})
    }
  };

  const resp = await fetch(`${drupalBase.replace(/\/$/, '')}/jsonapi/node/order`, {
    method: 'POST',
    headers: {
      Authorization: auth,
      'Content-Type': 'application/vnd.api+json',
      Accept: 'application/vnd.api+json'
    },
    body: JSON.stringify(payload)
  });

  const text = await resp.text();
  if (!resp.ok) {
    throw new Error(`Drupal order create failed (${resp.status}): ${text}`);
  }
  const json = text ? JSON.parse(text) : null;

  return {
    nid: json?.data?.attributes?.drupal_internal__nid,
    uuid: json?.data?.id,
    title: json?.data?.attributes?.title
  };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  try {
    // Expecting the frontend to send the Drupal user UUID it got from /api/drupal-sync-user
    const { items, address, drupalUserUuid } = req.body || {};

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'No items' });
    }

    // Build PayPal items + compute total
    let total = 0;
    const paypalItems = items.map(({ id, qty }) => {
      const p = PRICES[id];
      if (!p) throw new Error(`Unknown item: ${id}`);
      const quantity = Math.max(1, parseInt(qty, 10) || 1);
      total += p.price * quantity;
      return {
        name: p.name,
        quantity: String(quantity),
        unit_amount: { currency_code: 'GBP', value: p.price.toFixed(2) }
      };
    });

    const token = await getAccessToken();

    const body = {
      intent: 'CAPTURE',
      purchase_units: [{
        amount: {
          currency_code: 'GBP',
          value: total.toFixed(2),
          breakdown: { item_total: { currency_code: 'GBP', value: total.toFixed(2) } }
        },
        items: paypalItems,
        ...(address ? {
          shipping: {
            name: { full_name: address.fullName?.slice(0, 300) || 'Customer' },
            address: {
              address_line_1: address.address1?.slice(0, 300) || '',
              address_line_2: (address.address2 || '').slice(0, 300),
              admin_area_2: address.city?.slice(0, 120) || '',
              postal_code: address.postcode?.slice(0, 60) || '',
              country_code: (address.country || 'GB').slice(0, 2).toUpperCase()
            }
          }
        } : {})
      }],
      application_context: { shipping_preference: address ? 'SET_PROVIDED_ADDRESS' : 'NO_SHIPPING' }
    };

    const ppResp = await fetch(`${PP_BASE}/v2/checkout/orders`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });

    const order = await ppResp.json();
    if (!ppResp.ok) {
      console.error('PayPal create error', order);
      return res.status(ppResp.status).json(order);
    }

    // ---- DRUPAL ORDER SYNC (non-blocking failure policy optional) ----
    const amountMinor = Math.round(total * 100);
    let drupal = null;
    try {
      drupal = await createDrupalOrder({
        drupalBase: process.env.DRUPAL_BASE_URL,
        apiUser: process.env.DRUPAL_ADMIN_USER,
        apiPass: process.env.DRUPAL_ADMIN_PASS,
        cartId: order.id,
        paymentId: order.id,
        currency: 'GBP',
        amountMinor,
        items,
        address,
        status: 'paid',
        userUuid: drupalUserUuid || undefined
      });
      console.log('[create-order] Drupal order created:', drupal);
    } catch (e) {
      // Decide if you want to fail the whole request or just warn.
      console.error('[create-order] Drupal order create failed:', e);
      // If you prefer hard-fail, uncomment the next line:
      // return res.status(502).json({ error: 'Drupal order create failed', detail: String(e) });
    }

    return res.status(200).json({
      id: order.id,          // PayPal order id
      drupal,                // { nid, uuid, title } or null if failed
      amount: total.toFixed(2),
      currency: 'GBP'
    });
  } catch (e) {
    console.error('create-order error', e);
    res.status(500).json({ error: 'Server error', detail: String(e.message || e) });
  }
}
