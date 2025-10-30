import { authState } from './auth.js';
import { validateAddress } from './validation.js';

function GBP(n){ return '£' + Number(n).toFixed(2); }

const CART_KEY = 'bz_cart_v3';
const ADDRESS_KEY = 'bz_address_v1';
let cart = JSON.parse(localStorage.getItem(CART_KEY) || '[]');
let address = JSON.parse(localStorage.getItem(ADDRESS_KEY) || 'null') || null;

const save = ()=>localStorage.setItem(CART_KEY, JSON.stringify(cart));
const subtotal = ()=>cart.reduce((s,i)=>s + i.price*i.qty, 0);
const count = ()=>cart.reduce((s,i)=>s + i.qty, 0);
const getQty = (id)=> (cart.find(x=>x.id===id)?.qty || 0);

const yearEl = document.getElementById('year');
const fab = document.getElementById('cartFab');
const drawer = document.getElementById('cartDrawer');
const list = document.getElementById('cartList');
const subtotalEl = document.getElementById('cartSubtotal');
const countEl = document.getElementById('cartCount');
const clearBtn = document.getElementById('clearCart');
const menuContainer = document.getElementById('menu');

const addressForm = document.getElementById('deliveryForm');
const saveAddressBtn = document.getElementById('saveAddress');
const addressStatus = document.getElementById('addressStatus');
const checkoutGuard = document.getElementById('checkoutGuard');
const signedInAs = document.getElementById('signedInAs');

async function prefillAddressFromDrupal(idToken){
  const resp = await fetch('/api/drupal-get-address', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken })
  });
  const json = await resp.json();
  if (!json.ok || !json.found) return null;

  // address may be null if the user never saved it
  return {
    drupalUserUuid: json.uuid,
    address: json.address || null
  };
}


async function buildMenu(){
  menuContainer.innerHTML = '<p>Loading menu...</p>';
  const res = await fetch('./menu.json');
  const data = await res.json();

  const grouped = {};
  data.forEach(item=>{
    grouped[item.category] = grouped[item.category] || [];
    grouped[item.category].push(item);
  });

  menuContainer.innerHTML = '';
  Object.entries(grouped).forEach(([cat, items])=>{
    const heading = document.createElement('h3');
    heading.textContent = cat;
    menuContainer.appendChild(heading);

    items.forEach(item=>{
      const card = document.createElement('article');
      card.className = 'menu-card';
      card.dataset.id = item.id;
      card.dataset.name = item.name;
      card.dataset.price = item.price;

      card.innerHTML = `
        <div class="menu-head">
          <img class="thumb" src="${item.thumb}" alt="${item.name}">
          <div class="title">${item.name}</div>
          <div class="price">${GBP(item.price)}</div>
          <div class="toggle">▾</div>
        </div>
        <div class="menu-body">
          <p class="note">${item.desc || ''}</p>
          <img class="main-image" src="${item.image}" alt="${item.name}">
          <div class="menu-actions">
            <button class="add">Add</button>
          </div>
        </div>
      `;
      menuContainer.appendChild(card);
    });
  });

  bindMenuHandlers();
}



function setAddButtonLabel(btn, id){
  const q = getQty(id);
  btn.textContent = q > 0 ? `Add (${q})` : 'Add';
}

function bindMenuHandlers(){
  menuContainer.querySelectorAll('.menu-head').forEach(head=>{
    head.addEventListener('click', ()=>{
      head.closest('.menu-card').classList.toggle('open');
    });
  });

  menuContainer.querySelectorAll('.menu-card').forEach(card=>{
    const id = card.dataset.id;
    const name = card.dataset.name;
    const price = parseFloat(card.dataset.price);
    const addBtn = card.querySelector('.add');
    setAddButtonLabel(addBtn, id);

    addBtn.addEventListener('click', (ev)=>{
      ev.stopPropagation();
      const existing = cart.find(i=>i.id===id && i.price===price);
      if(existing){ existing.qty += 1; } else { cart.push({id,name,price,qty:1}); }
      save(); render();
      setAddButtonLabel(addBtn, id);
      if(!drawer.classList.contains('open')) toggleDrawer(true);
    });
  });
}

function toggleDrawer(force){
  const open = (typeof force === 'boolean') ? force : !drawer.classList.contains('open');
  drawer.classList.toggle('open', open);
  fab.setAttribute('aria-expanded', open ? 'true':'false');
}
fab.addEventListener('click', ()=>toggleDrawer());

document.addEventListener('click', (e)=>{
  if(!drawer.classList.contains('open')) return;
  const inside = drawer.contains(e.target) || fab.contains(e.target);
  if(!inside) toggleDrawer(false);
});

clearBtn.addEventListener('click', ()=>{
  cart = []; save(); render();
  document.querySelectorAll('.menu-card .add').forEach((btn)=>{
    const parent = btn.closest('.menu-card');
    setAddButtonLabel(btn, parent.dataset.id);
  });
});

function fillFormFromAddress() {
  if (!address) return;
  document.getElementById('fullName').value = address.fullName || '';
  document.getElementById('phone').value = address.phone || '';
  document.getElementById('address1').value = address.address1 || '';
  document.getElementById('address2').value = address.address2 || '';
  document.getElementById('city').value = address.city || '';
  document.getElementById('postcode').value = address.postcode || '';
  document.getElementById('notes').value = address.notes || '';
}

function readFormFields(){
  return {
    fullName: document.getElementById('fullName').value.trim(),
    phone: document.getElementById('phone').value.trim(),
    address1: document.getElementById('address1').value.trim(),
    address2: document.getElementById('address2').value.trim(),
    city: document.getElementById('city').value.trim(),
    postcode: document.getElementById('postcode').value.trim().toUpperCase(),
    notes: document.getElementById('notes').value.trim(),
  };
}

saveAddressBtn?.addEventListener('click', async () => {
  const fields = readFormFields();
  const { valid, errors } = validateAddress(fields);
  if (!valid) {
    addressStatus.textContent = Object.values(errors)[0];
    return;
  }

  address = fields;
  localStorage.setItem(ADDRESS_KEY, JSON.stringify(address));
  addressStatus.textContent = '✅ Address saved';

  // 🔗 Sync to Drupal if Google-signed-in
  try {
    if (authState?.idToken) {
      const resp = await fetch('/api/drupal-sync-user', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: authState.idToken, address })
      });
      const ct = resp.headers.get('content-type') || '';
      if (!ct.includes('application/json')) {
        throw new Error(`Unexpected response (${resp.status})`);
      }
      const data = await resp.json();
      if (data?.ok) {
        addressStatus.textContent = `✅ Address saved (Drupal user ${data.action})`;
        console.log(`Drupal user ${data.action}:`, data.user?.id);
      } else {
        addressStatus.textContent = '⚠️ Saved locally (Drupal sync failed)';
        console.warn('Drupal sync failed:', data);
      }
    } else {
      console.log('No Google idToken — skipped Drupal sync');
    }
  } catch (e) {
    console.error('Drupal sync error:', e);
    addressStatus.textContent = '⚠️ Saved locally (Drupal sync error)';
  }

  updateCheckoutGuard();
  render();
});



document.addEventListener('auth:changed', async ()=>{
  if (authState.signedIn && authState.profile) {
    signedInAs.style.display = 'block';
    signedInAs.textContent = `Signed in as ${authState.profile.name} (${authState.profile.email})`;
    addressForm.style.display = 'block';

    // NEW: try to prefill from Drupal
    try {
      const result = await prefillAddressFromDrupal(authState.idToken);
      if (result && result.address) {
        // store UUID so we can attach the order to this user
        window.drupalUserUuid = result.drupalUserUuid;

        // update in-memory + localStorage + form
        address = result.address;
        localStorage.setItem(ADDRESS_KEY, JSON.stringify(address));
        fillFormFromAddress();
        addressStatus.textContent = '✅ Loaded saved address from your account';
      } else {
        // still allow manual entry
        fillFormFromAddress();
      }
    } catch (e) {
      console.warn('Prefill from Drupal failed:', e);
      fillFormFromAddress();
    }
  } else {
    signedInAs.style.display = 'none';
    addressForm.style.display = 'none';
  }
  updateCheckoutGuard();
  render();
});


function updateCheckoutGuard(){
  const ok = authState.signedIn && !!address;
  checkoutGuard.textContent = ok
    ? 'Ready to checkout.'
    : 'Sign in and save your delivery address to enable checkout.';
}

function render(){
  yearEl.textContent = new Date().getFullYear();
  countEl.textContent = count();
  subtotalEl.textContent = GBP(subtotal());

  if(cart.length === 0){
    list.innerHTML = '<div class="empty">Your cart is empty.</div>';
  }else{
    list.innerHTML = '';
    cart.forEach((item, idx)=>{
      const row = document.createElement('div');
      row.className = 'row';
      row.innerHTML = `
        <div>${item.name}</div>
        <div class="qty">
          <button aria-label="Decrease">−</button>
          <div>${item.qty}</div>
          <button aria-label="Increase">+</button>
        </div>
        <div style="text-align:right">${GBP(item.price*item.qty)}</div>
        <button class="remove" title="Remove">×</button>
      `;
      const [minusBtn, plusBtn] = row.querySelectorAll('.qty button');
      const removeBtn = row.querySelector('.remove');

      minusBtn.addEventListener('click', ()=>{
        item.qty = Math.max(0, item.qty - 1);
        if(item.qty===0){ cart.splice(idx,1); }
        save(); render();
        const btn = document.querySelector(`.menu-card[data-id="${item.id}"] .add`);
        if(btn) setAddButtonLabel(btn, item.id);
      });
      plusBtn.addEventListener('click', ()=>{
        item.qty += 1; save(); render();
        const btn = document.querySelector(`.menu-card[data-id="${item.id}"] .add`);
        if(btn) setAddButtonLabel(btn, item.id);
      });
      removeBtn.addEventListener('click', ()=>{
        const id = item.id;
        cart.splice(idx,1); save(); render();
        const btn = document.querySelector(`.menu-card[data-id="${id}"] .add`);
        if(btn) setAddButtonLabel(btn, id);
      });

      list.appendChild(row);
    });
  }

  renderPayPal();
}

function renderPayPal(){
  const container = document.getElementById('paypal-button-container');
  container.innerHTML = '';

  const total = subtotal();

  if (!authState.signedIn || !address || total <= 0) {
    const msg = document.createElement('div');
    msg.className = 'note';
    msg.textContent = 'Checkout disabled: sign in and save your delivery address.';
    container.appendChild(msg);
    return;
  }

  paypal.Buttons({
    style: { layout: 'vertical', shape:'pill', label:'checkout' },
    fundingSource: paypal.FUNDING.PAYPAL,
 createOrder: async () => {
  const items = cart.map(i => ({ id: i.id, qty: i.qty }));
  const resp = await fetch('/api/create-order', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      items,
      address,
      drupalUserUuid: window.drupalUserUuid || null
    })
  }).then(r => r.json());
  if (!resp?.id) throw new Error('Failed to create order');
  return resp.id;
},
    onApprove: async (data) => {
      const capture = await fetch('/api/capture-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderID: data.orderID })
      }).then(r => r.json());

      cart = []; save(); render(); toggleDrawer(true);
      const msg = document.createElement('div');
      msg.className='empty';
      msg.innerHTML = `✅ Payment complete. Ref: <strong>${capture?.id || data.orderID}</strong>. We’ll deliver to ${address.address1}, ${address.city}, ${address.postcode}.`;
      list.innerHTML = ''; list.appendChild(msg);
      document.querySelectorAll('.menu-card .add').forEach((btn)=>{
        btn.textContent = 'Add';
      });
    },
    onError: (err)=>{ console.error(err); alert('PayPal error. Please try again.'); }
  }).render('#paypal-button-container');
}

document.addEventListener('DOMContentLoaded', async ()=>{
  await buildMenu();
  updateCheckoutGuard();
  render();
});
