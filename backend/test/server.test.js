'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { afterEach, beforeEach, test } = require('node:test');
const { createApp } = require('../server');

let app;
let db;
let server;
let baseUrl;

beforeEach(async () => {
    ({ app, db } = createApp({ dbPath: ':memory:' }));
    server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});

afterEach(async () => {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    db.close();
});

async function request(path, { method = 'GET', body, cookie } = {}) {
    const headers = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (cookie) headers.cookie = cookie;
    const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body)
    });
    const result = {
        status: response.status,
        headers: response.headers,
        data: response.status === 204 ? null : await response.json(),
        cookie: response.headers.get('set-cookie')?.split(';', 1)[0]
    };
    return result;
}

async function signup(role, index) {
    const name = `${role} user ${index}`;
    const email = `${role}${index}@gmail.com`;
    const phone = `+254${role === 'farmer' ? '7' : '1'}${String(index).padStart(8, '0')}`;
    const salt = crypto.randomBytes(16);
    const passwordHash = crypto.scryptSync('StrongPass123', salt, 64,
        { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
    const id = crypto.randomUUID();
    await db.run(`INSERT INTO users (id, name, email, phone, role, password_salt, password_hash, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, name, email, phone, role, salt.toString('hex'), passwordHash.toString('hex'), new Date().toISOString()]);
    const response = await request('/api/auth/login', {
        method: 'POST', body: { identifier: email, password: 'StrongPass123' }
    });
    assert.equal(response.status, 200);
    return { ...response.data.user, cookie: response.cookie };
}

async function fundWallet(user, balance = 100000) {
    const created = await request('/api/wallet/create', { method: 'POST', cookie: user.cookie, body: {} });
    assert.equal(created.status, 201);
    await db.run('UPDATE wallet_accounts SET balance_cents = ? WHERE user_id = ?', [balance, user.id]);
    return created.data.wallet;
}

test('serves the health endpoint and existing app pages', async () => {
    assert.deepEqual((await request('/api/health')).data, { status: 'ok' });
    assert.equal((await fetch(`${baseUrl}/signup.html`)).status, 200);
    assert.equal((await fetch(`${baseUrl}/brand-theme.css`)).status, 200);
    assert.equal((await fetch(`${baseUrl}/brand.js`)).status, 200);
    assert.equal((await fetch(`${baseUrl}/mobile-layout.css`)).status, 200);
    assert.equal((await fetch(`${baseUrl}/assets/kitui-farm-emblem.png`)).status, 200);
    const versionResponse = await fetch(`${baseUrl}/version.json`);
    assert.equal(versionResponse.status, 200);
    assert.match((await versionResponse.json()).version, /^\d+\.\d+/);
});

test('authenticates users, rejects duplicate identities, and uses an HTTP-only cookie', async () => {
    const created = await signup('buyer', 1);
    assert.ok(created.cookie.startsWith('kitui_farm_session='));
    assert.equal(created.passwordHash, undefined);
    assert.equal((await request('/api/auth/me', { cookie: created.cookie })).data.user.id, created.id);

    const duplicate = await request('/api/auth/signup', {
        method: 'POST',
        body: {
            name: 'Another Buyer',
            email: 'buyer1@gmail.com',
            phone: '+254712345679',
            role: 'buyer',
            password: 'StrongPass123'
        }
    });
    assert.equal(duplicate.status, 409);

    const login = await request('/api/auth/login', {
        method: 'POST',
        body: { identifier: 'buyer1@gmail.com', password: 'StrongPass123' }
    });
    assert.equal(login.status, 200);
    assert.equal(login.data.user.id, created.id);
    assert.match(login.headers.get('set-cookie'), /HttpOnly/);

    const badLogin = await request('/api/auth/login', {
        method: 'POST',
        body: { identifier: 'buyer1@gmail.com', password: 'not-the-password' }
    });
    assert.equal(badLogin.status, 401);
});

test('persists profile and settings updates and rejects unauthenticated access', async () => {
    const buyer = await signup('buyer', 2);
    assert.equal((await request('/api/settings')).status, 401);
    const profile = await request('/api/profile', {
        method: 'PATCH',
        cookie: buyer.cookie,
        body: { name: 'Updated Buyer', location: 'Kitui Central' }
    });
    assert.equal(profile.data.user.name, 'Updated Buyer');
    assert.equal(profile.data.user.location, 'Kitui Central');

    const settings = { theme: 'dark', density: 'compact', confirmDeletes: false };
    assert.deepEqual((await request('/api/settings', {
        method: 'PUT', cookie: buyer.cookie, body: settings
    })).data.settings, settings);
    assert.deepEqual((await request('/api/settings', { cookie: buyer.cookie })).data.settings, settings);
});

test('enforces listing ownership, validates input, and completes an atomic order', async () => {
    const farmer = await signup('farmer', 3);
    const buyer = await signup('buyer', 3);
    const listingResponse = await request('/api/listings', {
        method: 'POST',
        cookie: farmer.cookie,
        body: {
            name: 'Fresh Cowpeas',
            category: 'Grains & Pulses',
            quantity: 25,
            minimumOrder: 5,
            price: 70,
            location: 'Kitui',
            image: ''
        }
    });
    assert.equal(listingResponse.status, 201);
    const listing = listingResponse.data.listing;
    assert.equal(listing.farmerId, farmer.id);
    assert.equal((await request('/api/listings', { cookie: buyer.cookie, method: 'POST', body: {} })).status, 403);
    assert.equal((await request(`/api/listings/${listing.id}`, {
        method: 'DELETE', cookie: buyer.cookie
    })).status, 403);

    await fundWallet(buyer);
    const checkoutId = crypto.randomUUID();
    const checkout = {
        checkoutId,
        items: [{ productId: listing.id, quantity: 10 }],
        address: 'Kitui Central',
        paymentMethod: 'KITUI FARM Wallet'
    };
    const orderResponse = await request('/api/orders', {
        method: 'POST',
        cookie: buyer.cookie,
        body: checkout
    });
    assert.equal(orderResponse.status, 201);
    assert.equal(orderResponse.data.orders[0].total, 700);
    assert.equal(orderResponse.data.orders[0].status, 'Processing');
    assert.equal(orderResponse.data.orders[0].paymentStatus, 'Paid with wallet');
    assert.equal((await request('/api/listings?scope=mine', { cookie: farmer.cookie })).data.listings[0].quantity, 15);
    assert.equal((await request('/api/orders', { cookie: farmer.cookie })).data.orders[0].id, orderResponse.data.orders[0].id);

    const replay = await request('/api/orders', { method: 'POST', cookie: buyer.cookie, body: checkout });
    assert.equal(replay.status, 200);
    assert.equal(replay.data.orders[0].id, orderResponse.data.orders[0].id);
    assert.equal((await request('/api/listings?scope=mine', { cookie: farmer.cookie })).data.listings[0].quantity, 15);

    const overOrder = await request('/api/orders', {
        method: 'POST',
        cookie: buyer.cookie,
        body: {
            checkoutId: crypto.randomUUID(),
            items: [{ productId: listing.id, quantity: 20 }],
            address: 'Kitui Central',
            paymentMethod: 'KITUI FARM Wallet'
        }
    });
    assert.equal(overOrder.status, 409);
    assert.equal((await request('/api/listings?scope=mine', { cookie: farmer.cookie })).data.listings[0].quantity, 15);
    assert.equal((await request('/api/orders', { cookie: buyer.cookie })).data.orders.length, 1);

    assert.equal((await request(`/api/orders/${orderResponse.data.orders[0].id}`, {
        method: 'DELETE', cookie: buyer.cookie
    })).status, 204);
    assert.equal((await request('/api/listings?scope=mine', { cookie: farmer.cookie })).data.listings[0].quantity, 25);
    assert.equal((await request('/api/orders', { cookie: buyer.cookie })).data.orders.length, 0);
    assert.equal((await request('/api/orders', { cookie: farmer.cookie })).data.orders[0].status, 'Cancelled');
    assert.equal((await request('/api/wallet', { cookie: buyer.cookie })).data.wallet.balance, 1000);
    assert.equal((await request('/api/wallet', { cookie: farmer.cookie })).data.wallet.balance, 0);
});

test('wallet checkout debits the buyer and credits each farmer exactly once', async () => {
    const farmer = await signup('farmer', 30);
    const buyer = await signup('buyer', 30);
    const buyerWallet = await fundWallet(buyer);

    const listingResponse = await request('/api/listings', {
        method: 'POST',
        cookie: farmer.cookie,
        body: {
            name: 'Wallet Checkout Maize', category: 'Grains & Pulses', quantity: 20,
            minimumOrder: 5, price: 70, location: 'Kitui', image: ''
        }
    });
    assert.equal(listingResponse.status, 201);
    const checkout = {
        checkoutId: crypto.randomUUID(),
        items: [{ productId: listingResponse.data.listing.id, quantity: 5 }],
        address: 'Kitui',
        paymentMethod: 'KITUI FARM Wallet'
    };
    const response = await request('/api/orders', { method: 'POST', cookie: buyer.cookie, body: checkout });
    assert.equal(response.status, 201);
    assert.equal(response.data.orders[0].status, 'Processing');
    assert.equal(response.data.orders[0].paymentStatus, 'Paid with wallet');

    const buyerWalletAfter = (await request('/api/wallet', { cookie: buyer.cookie })).data;
    const farmerWalletAfter = (await request('/api/wallet', { cookie: farmer.cookie })).data;
    assert.equal(buyerWalletAfter.wallet.balance, 650);
    assert.equal(farmerWalletAfter.wallet.balance, 350);
    assert.equal(buyerWalletAfter.transactions.filter(row => row.type === 'purchase' && row.status === 'completed').length, 1);
    const sale = farmerWalletAfter.transactions.find(row => row.type === 'sale');
    assert.equal(sale.amount, 350);
    assert.equal(sale.counterpartyWalletId, buyerWallet.id);

    const replay = await request('/api/orders', { method: 'POST', cookie: buyer.cookie, body: checkout });
    assert.equal(replay.status, 200);
    assert.equal((await request('/api/wallet', { cookie: buyer.cookie })).data.wallet.balance, 650);
    assert.equal((await request('/api/wallet', { cookie: farmer.cookie })).data.wallet.balance, 350);
});

test('wallet-to-wallet transfers credit the recipient once and debit the sender', async () => {
    const sender = await signup('buyer', 31);
    const recipient = await signup('farmer', 31);
    await fundWallet(sender, 100000);
    const recipientWallet = await fundWallet(recipient, 0);
    const idempotencyKey = crypto.randomUUID();
    const body = { recipient: recipientWallet.id, amount: 100, idempotencyKey };

    const transfer = await request('/api/wallet/transfers', { method: 'POST', cookie: sender.cookie, body });
    assert.equal(transfer.status, 201);
    assert.equal(transfer.data.transfer.status, 'completed');
    assert.equal((await request('/api/wallet', { cookie: sender.cookie })).data.wallet.balance, 900);
    const recipientWalletAfter = (await request('/api/wallet', { cookie: recipient.cookie })).data;
    assert.equal(recipientWalletAfter.wallet.balance, 100);
    assert.equal(recipientWalletAfter.transactions.filter(row => row.type === 'transfer' && row.direction === 'credit').length, 1);

    const replay = await request('/api/wallet/transfers', { method: 'POST', cookie: sender.cookie, body });
    assert.equal(replay.status, 200);
    assert.equal((await request('/api/wallet', { cookie: sender.cookie })).data.wallet.balance, 900);
    assert.equal((await request('/api/wallet', { cookie: recipient.cookie })).data.wallet.balance, 100);
});

test('splits multi-farmer checkouts so each farmer controls only their own order', async () => {
    const firstFarmer = await signup('farmer', 5);
    const secondFarmer = await signup('farmer', 6);
    const buyer = await signup('buyer', 5);
    const addListing = async (farmer, name) => {
        const response = await request('/api/listings', {
            method: 'POST',
            cookie: farmer.cookie,
            body: {
                name,
                category: 'Fruits',
                quantity: 40,
                minimumOrder: 5,
                price: 20,
                location: 'Kitui',
                image: ''
            }
        });
        assert.equal(response.status, 201);
        return response.data.listing;
    };
    const buyerWallet = await fundWallet(buyer);
    assert.ok(buyerWallet.id);
    const firstListing = await addListing(firstFarmer, 'Mangoes');
    const secondListing = await addListing(secondFarmer, 'Oranges');
    const checkout = await request('/api/orders', {
        method: 'POST',
        cookie: buyer.cookie,
        body: {
            checkoutId: crypto.randomUUID(),
            items: [
                { productId: firstListing.id, quantity: 5 },
                { productId: secondListing.id, quantity: 10 }
            ],
            address: 'Kitui',
            paymentMethod: 'KITUI FARM Wallet'
        }
    });
    assert.equal(checkout.status, 201);
    assert.equal(checkout.data.orders.length, 2);

    const firstOrders = (await request('/api/orders', { cookie: firstFarmer.cookie })).data.orders;
    const secondOrders = (await request('/api/orders', { cookie: secondFarmer.cookie })).data.orders;
    assert.equal(firstOrders.length, 1);
    assert.equal(secondOrders.length, 1);
    assert.equal(firstOrders[0].items[0].productId, firstListing.id);
    assert.equal(secondOrders[0].items[0].productId, secondListing.id);

    assert.equal((await request(`/api/orders/${firstOrders[0].id}/status`, {
        method: 'PATCH', cookie: firstFarmer.cookie, body: { status: 'Packed' }
    })).status, 200);
    const untouchedFarmerOrder = (await request('/api/orders', { cookie: secondFarmer.cookie })).data.orders[0];
    assert.equal(untouchedFarmerOrder.status, 'Processing');
    assert.equal(untouchedFarmerOrder.paymentStatus, 'Paid with wallet');
});

test('rejects cross-origin state changes and expires sessions on logout', async () => {
    const buyer = await signup('buyer', 4);
    const foreign = await fetch(`${baseUrl}/api/settings`, {
        method: 'PUT',
        headers: {
            cookie: buyer.cookie,
            origin: 'https://attacker.example',
            'content-type': 'application/json'
        },
        body: JSON.stringify({ theme: 'dark', density: 'compact', confirmDeletes: true })
    });
    assert.equal(foreign.status, 403);

    assert.equal((await request('/api/auth/logout', { method: 'POST', cookie: buyer.cookie })).status, 204);
    assert.equal((await request('/api/auth/me', { cookie: buyer.cookie })).status, 401);
});

test('returns reserved stock when a buyer cancels through the status endpoint', async () => {
    const farmer = await signup('farmer', 7);
    const buyer = await signup('buyer', 7);
    const listingResponse = await request('/api/listings', {
        method: 'POST',
        cookie: farmer.cookie,
        body: {
            name: 'Sweet Potatoes',
            category: 'Roots & Tubers',
            quantity: 30,
            minimumOrder: 5,
            price: 40,
            location: 'Kitui',
            image: ''
        }
    });
    assert.equal(listingResponse.status, 201);
    const listing = listingResponse.data.listing;
    await fundWallet(buyer);
    const checkout = await request('/api/orders', {
        method: 'POST',
        cookie: buyer.cookie,
        body: {
            checkoutId: crypto.randomUUID(),
            items: [{ productId: listing.id, quantity: 10 }],
            address: 'Kitui',
            paymentMethod: 'KITUI FARM Wallet'
        }
    });
    assert.equal(checkout.status, 201);
    const orderId = checkout.data.orders[0].id;
    const stock = async () => (await request('/api/listings?scope=mine', { cookie: farmer.cookie })).data.listings[0].quantity;
    assert.equal(await stock(), 20);

    const cancel = await request(`/api/orders/${orderId}/status`, {
        method: 'PATCH', cookie: buyer.cookie, body: { status: 'Cancelled' }
    });
    assert.equal(cancel.status, 200);
    assert.equal(cancel.data.order.status, 'Cancelled');
    assert.equal(await stock(), 30);
    assert.equal((await request('/api/wallet', { cookie: buyer.cookie })).data.wallet.balance, 1000);
    assert.equal((await request('/api/wallet', { cookie: farmer.cookie })).data.wallet.balance, 0);

    assert.equal((await request(`/api/orders/${orderId}/status`, {
        method: 'PATCH', cookie: buyer.cookie, body: { status: 'Cancelled' }
    })).status, 403);
    assert.equal(await stock(), 30);
});

// ---------------------------------------------------------------------------
// Daraja M-Pesa deposits and withdrawals
// ---------------------------------------------------------------------------

const MPESA_ENV_KEYS = ['MPESA_ENV', 'MPESA_CONSUMER_KEY', 'MPESA_CONSUMER_SECRET', 'MPESA_SHORTCODE',
    'MPESA_PASSKEY', 'MPESA_CALLBACK_SECRET', 'MPESA_CALLBACK_BASE_URL', 'MPESA_TRANSACTION_TYPE',
    'DARAJA_ENV', 'DARAJA_CONSUMER_KEY', 'DARAJA_CONSUMER_SECRET', 'DARAJA_INITIATOR_NAME',
    'DARAJA_SECURITY_CREDENTIAL', 'DARAJA_SHORTCODE', 'DARAJA_CALLBACK_SECRET', 'DARAJA_AUTO_PAYOUT',
    'RENDER_EXTERNAL_URL'];

function useMpesaEnv(overrides = {}) {
    const previous = Object.fromEntries(MPESA_ENV_KEYS.map(key => [key, process.env[key]]));
    for (const key of MPESA_ENV_KEYS) delete process.env[key];
    Object.assign(process.env, {
        MPESA_ENV: 'sandbox',
        MPESA_CONSUMER_KEY: 'test-consumer-key',
        MPESA_CONSUMER_SECRET: 'test-consumer-secret',
        MPESA_SHORTCODE: '174379',
        MPESA_PASSKEY: 'test-passkey',
        MPESA_CALLBACK_SECRET: 'c'.repeat(40),
        MPESA_CALLBACK_BASE_URL: 'https://kitui-farm.onrender.com',
        MPESA_TRANSACTION_TYPE: 'CustomerPayBillOnline'
    }, overrides);
    return () => {
        for (const key of MPESA_ENV_KEYS) {
            if (previous[key] === undefined) delete process.env[key];
            else process.env[key] = previous[key];
        }
    };
}

function stubDaraja(routes) {
    const realFetch = global.fetch;
    const calls = [];
    global.fetch = async (url, options = {}) => {
        const target = String(url);
        if (target.startsWith('https://sandbox.safaricom.co.ke') || target.startsWith('https://api.safaricom.co.ke')) {
            const body = options.body ? JSON.parse(options.body) : null;
            calls.push({ target, body });
            if (target.includes('/oauth/v1/generate')) return jsonResponse({ access_token: 'test-token', expires_in: '3599' });
            for (const [fragment, reply] of routes) {
                if (target.includes(fragment)) return jsonResponse(reply, 200);
            }
            return jsonResponse({ errorMessage: `Unexpected Daraja call to ${target}` }, 404);
        }
        return realFetch(url, options);
    };
    return { calls, restore: () => { global.fetch = realFetch; } };
}

function jsonResponse(body, status = 200) {
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function stkCallback({ checkoutId, resultCode = 0, resultDesc = 'The service request is processed successfully.', amount = 250, receipt = 'QAB12CD34E', phone = 254712345678 }) {
    return {
        Body: {
            stkCallback: {
                MerchantRequestID: 'MR-1', CheckoutRequestID: checkoutId, ResultCode: resultCode, ResultDesc: resultDesc,
                ...(resultCode === 0 ? { CallbackMetadata: { Item: [
                    { Name: 'Amount', Value: amount },
                    { Name: 'MpesaReceiptNumber', Value: receipt },
                    { Name: 'TransactionDate', Value: 20261111134455 },
                    { Name: 'PhoneNumber', Value: phone }
                ] } } : {})
            }
        }
    };
}

test('reports Daraja M-Pesa availability without leaking credentials', async () => {
    const restore = useMpesaEnv({ MPESA_CONSUMER_KEY: '' });
    try {
        const buyer = await signup('buyer', 40);
        const config = await request('/api/wallet/mpesa/config', { cookie: buyer.cookie });
        assert.equal(config.data.stkEnabled, false);
        assert.equal(config.data.provider, 'daraja');
        const deposit = await request('/api/wallet/mpesa/deposits/stk', {
            method: 'POST', cookie: buyer.cookie,
            body: { amount: 100, phone: '0712345678', idempotencyKey: crypto.randomUUID() }
        });
        assert.equal(deposit.status, 503);
        assert.match(deposit.data.error, /M-Pesa STK Push is not configured/);
        assert.equal(JSON.stringify(config.data).includes('test-consumer-key'), false);
    } finally { restore(); }
});

test('starts a Daraja STK Push deposit and credits the wallet exactly once', async () => {
    const buyer = await signup('buyer', 41);
    await fundWallet(buyer, 0);
    const restoreEnv = useMpesaEnv();
    const daraja = stubDaraja([['/mpesa/stkpush/v1/processrequest', {
        MerchantRequestID: 'MR-1', CheckoutRequestID: 'ws_CO_DEPOSIT_1', ResponseCode: '0',
        ResponseDescription: 'Success. Request accepted for processing',
        CustomerMessage: 'Success. Request accepted for processing'
    }]]);
    try {
        const deposit = await request('/api/wallet/mpesa/deposits/stk', {
            method: 'POST', cookie: buyer.cookie,
            body: { amount: 250, phone: '0712 345 678', idempotencyKey: crypto.randomUUID() }
        });
        assert.equal(deposit.status, 202);
        assert.equal(deposit.data.operation.status, 'processing');
        const push = daraja.calls.find(call => call.target.includes('/processrequest'));
        assert.equal(push.body.Amount, 250);
        assert.equal(push.body.PhoneNumber, '254712345678');
        assert.equal(push.body.BusinessShortCode, '174379');
        assert.equal(push.body.CallBackURL, `https://kitui-farm.onrender.com/api/payments/mpesa/callback/${'c'.repeat(40)}`);
        assert.match(push.body.Timestamp, /^\d{14}$/);
        assert.equal(Buffer.from(push.body.Password, 'base64').toString(), `174379test-passkey${push.body.Timestamp}`);

        const callback = await request(`/api/payments/mpesa/callback/${'c'.repeat(40)}`, {
            method: 'POST', body: stkCallback({ checkoutId: 'ws_CO_DEPOSIT_1' })
        });
        assert.equal(callback.status, 200);
        let wallet = (await request('/api/wallet', { cookie: buyer.cookie })).data;
        assert.equal(wallet.wallet.balance, 250);
        assert.equal(wallet.transactions.filter(row => row.type === 'deposit').length, 1);

        await request(`/api/payments/mpesa/callback/${'c'.repeat(40)}`, { method: 'POST', body: stkCallback({ checkoutId: 'ws_CO_DEPOSIT_1' }) });
        wallet = (await request('/api/wallet', { cookie: buyer.cookie })).data;
        assert.equal(wallet.wallet.balance, 250);
        assert.equal(wallet.transactions.filter(row => row.type === 'deposit').length, 1);

        const status = await request(`/api/wallet/mpesa/deposits/${deposit.data.operation.id}`, { cookie: buyer.cookie });
        assert.equal(status.data.operation.status, 'completed');
        assert.equal(status.data.operation.receipt, 'QAB12CD34E');
    } finally { daraja.restore(); restoreEnv(); }
});

test('records a cancelled M-Pesa prompt as a failed deposit without touching the balance', async () => {
    const buyer = await signup('buyer', 42);
    await fundWallet(buyer, 0);
    const restoreEnv = useMpesaEnv();
    const daraja = stubDaraja([['/mpesa/stkpush/v1/processrequest', {
        MerchantRequestID: 'MR-2', CheckoutRequestID: 'ws_CO_CANCEL_1', ResponseCode: '0',
        ResponseDescription: 'Success. Request accepted for processing'
    }]]);
    try {
        const deposit = await request('/api/wallet/mpesa/deposits/stk', {
            method: 'POST', cookie: buyer.cookie,
            body: { amount: 100, phone: '0712345678', idempotencyKey: crypto.randomUUID() }
        });
        assert.equal(deposit.status, 202);
        await request(`/api/payments/mpesa/callback/${'c'.repeat(40)}`, {
            method: 'POST', body: stkCallback({ checkoutId: 'ws_CO_CANCEL_1', resultCode: 1032, resultDesc: 'Request cancelled by user' })
        });
        const status = await request(`/api/wallet/mpesa/deposits/${deposit.data.operation.id}`, { cookie: buyer.cookie });
        assert.equal(status.data.operation.status, 'failed');
        assert.match(status.data.operation.message, /cancelled/i);
        assert.equal((await request('/api/wallet', { cookie: buyer.cookie })).data.wallet.balance, 0);
    } finally { daraja.restore(); restoreEnv(); }
});

test('reserves withdrawal funds, validates the M-Pesa number, and refunds a rejected request', async () => {
    const buyer = await signup('buyer', 43);
    await fundWallet(buyer, 100000);
    const admin = await signup('buyer', 44);
    await db.run('INSERT INTO wallet_admins (user_id, created_at) VALUES (?, ?)', [admin.id, new Date().toISOString()]);
    const restoreEnv = useMpesaEnv({ DARAJA_AUTO_PAYOUT: 'false' });
    try {
        const tooSmall = await request('/api/wallet/withdrawals', {
            method: 'POST', cookie: buyer.cookie,
            body: { amount: 5, phone: '0712345678', idempotencyKey: crypto.randomUUID() }
        });
        assert.equal(tooSmall.status, 400);
        const noPhone = await request('/api/wallet/withdrawals', {
            method: 'POST', cookie: buyer.cookie,
            body: { amount: 400, phone: '12345', idempotencyKey: crypto.randomUUID() }
        });
        assert.equal(noPhone.status, 400);

        const withdrawal = await request('/api/wallet/withdrawals', {
            method: 'POST', cookie: buyer.cookie,
            body: { amount: 400, phone: '0712 345 678', idempotencyKey: crypto.randomUUID() }
        });
        assert.equal(withdrawal.status, 202);
        assert.equal(withdrawal.data.operation.status, 'pending');
        assert.equal((await request('/api/wallet', { cookie: buyer.cookie })).data.wallet.balance, 600);

        const tooMuch = await request('/api/wallet/withdrawals', {
            method: 'POST', cookie: buyer.cookie,
            body: { amount: 5000, phone: '0712345678', idempotencyKey: crypto.randomUUID() }
        });
        assert.equal(tooMuch.status, 402);

        const requests = await request('/api/wallet/admin/operations', { cookie: admin.cookie });
        assert.equal(requests.data.requests.length, 1);
        assert.equal(requests.data.requests[0].details.phone, '+254712345678');
        const rejected = await request(`/api/wallet/admin/operations/${withdrawal.data.operation.id}/review`, {
            method: 'POST', cookie: admin.cookie, body: { decision: 'reject' }
        });
        assert.equal(rejected.status, 200);
        assert.equal((await request('/api/wallet', { cookie: buyer.cookie })).data.wallet.balance, 1000);
    } finally { restoreEnv(); }
});

test('pays a withdrawal through Daraja B2C automatically when DARAJA_AUTO_PAYOUT is on', async () => {
    const buyer = await signup('buyer', 45);
    await fundWallet(buyer, 100000);
    const restoreEnv = useMpesaEnv({
        DARAJA_ENV: 'sandbox',
        DARAJA_CONSUMER_KEY: 'b2c-key',
        DARAJA_CONSUMER_SECRET: 'b2c-secret',
        DARAJA_INITIATOR_NAME: 'testapi',
        DARAJA_SECURITY_CREDENTIAL: 'credential',
        DARAJA_SHORTCODE: '600000',
        DARAJA_CALLBACK_SECRET: 'd'.repeat(40),
        DARAJA_AUTO_PAYOUT: 'true',
        RENDER_EXTERNAL_URL: 'https://kitui-farm.onrender.com'
    });
    const daraja = stubDaraja([['/mpesa/b2c/v3/paymentrequest', {
        ConversationID: 'AG_20261111_1', OriginatorConversationID: 'ORIG_1', ResponseCode: '0',
        ResponseDescription: 'Accept the service request successfully.'
    }]]);
    try {
        const withdrawal = await request('/api/wallet/withdrawals', {
            method: 'POST', cookie: buyer.cookie,
            body: { amount: 400, phone: '0712345678', idempotencyKey: crypto.randomUUID() }
        });
        assert.equal(withdrawal.status, 202);
        assert.equal(withdrawal.data.operation.status, 'processing');
        const payout = daraja.calls.find(call => call.target.includes('/mpesa/b2c/v3/paymentrequest'));
        assert.equal(payout.body.Amount, '400');
        assert.equal(payout.body.PartyB, '254712345678');
        assert.equal(payout.body.PartyA, '600000');
        assert.match(payout.body.ResultURL, /\/api\/v1\/payments\/b2c-callback\?token=/);
        assert.equal((await request('/api/wallet', { cookie: buyer.cookie })).data.wallet.balance, 600);

        const wallet = (await request('/api/wallet', { cookie: buyer.cookie })).data;
        const details = wallet.operations[0].details;
        const callback = await request(`/api/v1/payments/b2c-callback?token=${'d'.repeat(40)}`, {
            method: 'POST',
            body: { Result: {
                ResultType: 0, ResultCode: 0, ResultDesc: 'The service request is processed successfully.',
                OriginatorConversationID: details.darajaOriginatorConversationID,
                ConversationID: 'AG_20261111_1', TransactionID: 'QCD33EFGHI',
                ResultParameters: { ResultParameter: [{ Key: 'TransactionAmount', Value: 400 }] }
            } }
        });
        assert.equal(callback.status, 200);
        const after = (await request('/api/wallet', { cookie: buyer.cookie })).data;
        assert.equal(after.wallet.balance, 1000, 'sandbox payouts return the reserved funds');
        assert.equal(after.operations[0].status, 'completed');
        assert.equal(after.operations[0].paymentReference, 'QCD33EFGHI');
        assert.ok(after.transactions.some(row => row.type === 'refund'));
    } finally { daraja.restore(); restoreEnv(); }
});

test('lets an administrator start a Daraja B2C payout from the admin console', async () => {
    const buyer = await signup('buyer', 46);
    await fundWallet(buyer, 100000);
    const admin = await signup('buyer', 47);
    await db.run('INSERT INTO wallet_admins (user_id, created_at) VALUES (?, ?)', [admin.id, new Date().toISOString()]);
    const restoreEnv = useMpesaEnv({
        DARAJA_CONSUMER_KEY: 'b2c-key', DARAJA_CONSUMER_SECRET: 'b2c-secret',
        DARAJA_INITIATOR_NAME: 'testapi', DARAJA_SECURITY_CREDENTIAL: 'credential',
        DARAJA_SHORTCODE: '600000', DARAJA_CALLBACK_SECRET: 'e'.repeat(40),
        DARAJA_AUTO_PAYOUT: 'false', RENDER_EXTERNAL_URL: 'https://kitui-farm.onrender.com'
    });
    const daraja = stubDaraja([['/mpesa/b2c/v3/paymentrequest', {
        ConversationID: 'AG_20261111_2', OriginatorConversationID: 'ORIG_2', ResponseCode: '0',
        ResponseDescription: 'Accept the service request successfully.'
    }]]);
    try {
        const withdrawal = await request('/api/wallet/withdrawals', {
            method: 'POST', cookie: buyer.cookie,
            body: { amount: 300, phone: '0712345678', idempotencyKey: crypto.randomUUID() }
        });
        assert.equal(withdrawal.data.operation.status, 'pending');

        const forbidden = await request(`/api/wallet/admin/operations/${withdrawal.data.operation.id}/daraja-payout`, {
            method: 'POST', cookie: buyer.cookie, body: {}
        });
        assert.equal(forbidden.status, 403);

        const payout = await request(`/api/wallet/admin/operations/${withdrawal.data.operation.id}/daraja-payout`, {
            method: 'POST', cookie: admin.cookie, body: {}
        });
        assert.equal(payout.status, 202);
        assert.equal(payout.data.operation.status, 'processing');
        const call = daraja.calls.find(item => item.target.includes('/mpesa/b2c/v3/paymentrequest'));
        assert.equal(call.body.Amount, '300');
        assert.equal(call.body.PartyB, '254712345678');
        assert.match(call.body.OriginatorConversationID, /^[A-Z0-9]{1,19}$/);

        const again = await request(`/api/wallet/admin/operations/${withdrawal.data.operation.id}/daraja-payout`, {
            method: 'POST', cookie: admin.cookie, body: {}
        });
        assert.equal(again.status, 409, 'a started payout cannot be sent twice');
        assert.equal((await request('/api/wallet', { cookie: buyer.cookie })).data.wallet.balance, 700);
    } finally { daraja.restore(); restoreEnv(); }
});

test('version 4 clean-slate migration wipes users, admins, wallets, orders, chats, and user listings once while preserving demo listings', async () => {
    const fs = require('node:fs');
    const os = require('node:os');
    const path = require('node:path');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kf-clean-slate-'));
    const dbPath = path.join(tmpDir, 'kitui.sqlite');
    const now = new Date().toISOString();
    const buyerId = crypto.randomUUID();
    const farmerId = crypto.randomUUID();
    const adminId = crypto.randomUUID();

    try {
        const first = createApp({ dbPath });
        await first.db.run('DELETE FROM wallet_schema_migrations WHERE version = 4');
        await first.db.run(
            "INSERT INTO users (id, name, email, phone, role, password_salt, password_hash, created_at) VALUES (?, ?, ?, ?, 'buyer', 's', 'h', ?)",
            [buyerId, 'Old Buyer', 'oldbuyer@gmail.com', '+254700000001', now]
        );
        await first.db.run(
            "INSERT INTO users (id, name, email, phone, role, password_salt, password_hash, created_at) VALUES (?, ?, ?, ?, 'farmer', 's', 'h', ?)",
            [farmerId, 'Old Farmer', 'oldfarmer@gmail.com', '+254700000002', now]
        );
        await first.db.run(
            "INSERT INTO users (id, name, email, phone, role, password_salt, password_hash, created_at) VALUES (?, ?, ?, ?, 'buyer', 's', 'h', ?)",
            [adminId, 'Old Admin', 'oldadmin@gmail.com', 'ADMIN-1', now]
        );
        await first.db.run('INSERT INTO wallet_admins (user_id, created_at) VALUES (?, ?)', [adminId, now]);
        await first.db.run('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)', ['tok-1', buyerId, Date.now() + 60_000]);
        await first.db.run(
            "INSERT INTO wallet_accounts (user_id, wallet_id, balance_cents, created_at, updated_at) VALUES (?, 'KF-OLD-1', 50000, ?, ?)",
            [buyerId, now, now]
        );
        await first.db.run(
            "INSERT INTO wallet_transactions (id, user_id, kind, amount_cents, reference_key, description, created_at) VALUES ('tx-1', ?, 'credit', 50000, 'ref-1', 'old credit', ?)",
            [buyerId, now]
        );
        await first.db.run(
            "INSERT INTO wallet_operations (id, user_id, kind, amount_cents, channel, status, created_at, updated_at) VALUES ('op-1', ?, 'deposit', 50000, 'mpesa', 'completed', ?, ?)",
            [buyerId, now, now]
        );
        await first.db.run("INSERT INTO checkout_requests (checkout_key, buyer_id, payload_hash, created_at) VALUES ('ck-1', ?, 'ph', ?)", [buyerId, now]);
        await first.db.run(
            "INSERT INTO orders (id, buyer_id, buyer_name, address, payment_method, status, checkout_key, total, created_at) VALUES ('ord-1', ?, 'Old Buyer', 'Kitui', 'KITUI FARM Wallet', 'Paid', 'ck-1', 200, ?)",
            [buyerId, now]
        );
        await first.db.run(
            "INSERT INTO order_items (order_id, product_id, farmer_id, name, seller_name, location, quantity, price) VALUES ('ord-1', 'l-1', ?, 'Tomatoes', 'Old Farmer', 'Kitui', 2, 100)",
            [farmerId]
        );
        await first.db.run(
            "INSERT INTO chat_conversations (id, buyer_id, farmer_id, listing_id, created_at, last_message_at) VALUES ('conv-1', ?, ?, 'l-1', ?, ?)",
            [buyerId, farmerId, now, now]
        );
        await first.db.run(
            "INSERT INTO chat_messages (id, conversation_id, sender_id, body, created_at) VALUES ('msg-1', 'conv-1', ?, 'hello', ?)",
            [buyerId, now]
        );
        await first.db.run(
            "INSERT INTO listings (id, farmer_id, seller_name, name, category, quantity, minimum_order, price, location, created_at) VALUES ('user-listing-1', ?, 'Old Farmer', 'Old Kale', 'Vegetables', 10, 1, 50, 'Kitui', ?)",
            [farmerId, now]
        );
        await first.db.close();

        const second = createApp({ dbPath });
        for (const table of [
            'users', 'wallet_admins', 'sessions', 'wallet_accounts', 'wallet_transactions',
            'wallet_operations', 'orders', 'checkout_requests', 'chat_conversations', 'chat_messages'
        ]) {
            const countRow = await second.db.get(`SELECT COUNT(*) AS count FROM ${table}`);
            assert.equal(countRow.count, 0, `${table} should be wiped on clean slate v4`);
        }
        const userListings = await second.db.get("SELECT COUNT(*) AS count FROM listings WHERE farmer_id NOT LIKE 'demo-%'");
        assert.equal(userListings.count, 0, 'user-created listings should be wiped');
        const demoListings = await second.db.get("SELECT COUNT(*) AS count FROM listings WHERE farmer_id LIKE 'demo-%'");
        assert.equal(demoListings.count, 6, 'demo produce listings should be preserved');
        const v4Row = await second.db.get('SELECT version FROM wallet_schema_migrations WHERE version = 4');
        assert.equal(v4Row.version, 4);

        // Insert a brand-new live record and confirm restarting does NOT wipe again.
        const freshId = crypto.randomUUID();
        await second.db.run(
            "INSERT INTO users (id, name, email, phone, role, password_salt, password_hash, created_at) VALUES (?, 'Fresh User', 'fresh@gmail.com', '+254799999999', 'buyer', 's', 'h', ?)",
            [freshId, now]
        );
        await second.db.close();

        const third = createApp({ dbPath });
        const freshCount = await third.db.get('SELECT COUNT(*) AS count FROM users');
        assert.equal(freshCount.count, 1, 'clean-slate v4 must only run once');
        await third.db.close();
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// Signup email fallback and Gmail OAuth verification
// ---------------------------------------------------------------------------

const GMAIL_ENV_KEYS = [
    'GMAIL_USER', 'GMAIL_OAUTH_CLIENT_ID', 'GMAIL_OAUTH_CLIENT_SECRET',
    'GMAIL_OAUTH_REFRESH_TOKEN', 'REQUIRE_EMAIL_VERIFICATION', 'PUBLIC_APP_URL'
];

function useGmailEnv(overrides = {}) {
    const previous = Object.fromEntries(GMAIL_ENV_KEYS.map(key => [key, process.env[key]]));
    for (const key of GMAIL_ENV_KEYS) delete process.env[key];
    Object.assign(process.env, overrides);
    return () => {
        for (const key of GMAIL_ENV_KEYS) {
            if (previous[key] === undefined) delete process.env[key];
            else process.env[key] = previous[key];
        }
    };
}

function stubGmail({ tokenStatus = 200, tokenBody = { access_token: 'gmail-test-token' }, sendStatus = 200, sendBody = { id: 'msg-1' } } = {}) {
    const realFetch = global.fetch;
    const calls = [];
    global.fetch = async (url, options = {}) => {
        const target = String(url);
        if (target.startsWith('https://oauth2.googleapis.com/')) {
            calls.push({ target, body: options.body ? String(options.body) : '' });
            return jsonResponse(tokenBody, tokenStatus);
        }
        if (target.startsWith('https://gmail.googleapis.com/')) {
            const parsed = options.body ? JSON.parse(options.body) : null;
            calls.push({ target, body: parsed });
            return jsonResponse(sendBody, sendStatus);
        }
        return realFetch(url, options);
    };
    return { calls, restore: () => { global.fetch = realFetch; } };
}

test('creates user account immediately when Gmail delivery is unconfigured', async () => {
    const restoreEnv = useGmailEnv();
    try {
        const payload = {
            name: 'Unconfigured Email Buyer',
            email: 'unconfigured@gmail.com',
            phone: '+254711111111',
            role: 'buyer',
            password: 'StrongPass123',
            remember: true
        };
        const signupRes = await request('/api/auth/signup', { method: 'POST', body: payload });
        assert.equal(signupRes.status, 201);
        assert.equal(signupRes.data.emailVerificationSkipped, true);
        assert.equal(signupRes.data.user.email, 'unconfigured@gmail.com');
        assert.ok(signupRes.data.token);
        assert.ok(signupRes.cookie.startsWith('kitui_farm_session='));
        assert.match(signupRes.headers.get('set-cookie'), /HttpOnly/);

        const pendingCount = await db.get('SELECT COUNT(*) AS count FROM pending_signups');
        assert.equal(pendingCount.count, 0);

        const me = await request('/api/auth/me', { cookie: signupRes.cookie });
        assert.equal(me.status, 200);
        assert.equal(me.data.user.id, signupRes.data.user.id);

        const dupEmail = await request('/api/auth/signup', {
            method: 'POST',
            body: { ...payload, phone: '+254711111112' }
        });
        assert.equal(dupEmail.status, 409);

        const dupPhone = await request('/api/auth/signup', {
            method: 'POST',
            body: { ...payload, email: 'otherbuyer@gmail.com' }
        });
        assert.equal(dupPhone.status, 409);
    } finally { restoreEnv(); }
});

test('falls back to direct account creation when Gmail OAuth authorization fails', async () => {
    const restoreEnv = useGmailEnv({
        GMAIL_USER: 'kituifarm@gmail.com',
        GMAIL_OAUTH_CLIENT_ID: 'client-id',
        GMAIL_OAUTH_CLIENT_SECRET: 'client-secret',
        GMAIL_OAUTH_REFRESH_TOKEN: 'expired-refresh-token',
        PUBLIC_APP_URL: 'https://monte-gg.github.io/kitui-farm'
    });
    const gmail = stubGmail({
        tokenStatus: 400,
        tokenBody: { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' }
    });
    try {
        const signupRes = await request('/api/auth/signup', {
            method: 'POST',
            body: {
                name: 'OAuth Fallback Farmer',
                email: 'oauthfallback@gmail.com',
                phone: '+254722222222',
                role: 'farmer',
                password: 'StrongPass123',
                remember: true
            }
        });
        assert.equal(signupRes.status, 201);
        assert.equal(signupRes.data.emailVerificationSkipped, true);
        assert.equal(signupRes.data.user.role, 'farmer');
        assert.ok(signupRes.data.token);
        assert.ok(gmail.calls.some(call => call.target.includes('oauth2.googleapis.com/token')));

        const pendingCount = await db.get('SELECT COUNT(*) AS count FROM pending_signups');
        assert.equal(pendingCount.count, 0);

        const loginRes = await request('/api/auth/login', {
            method: 'POST',
            body: { identifier: 'oauthfallback@gmail.com', password: 'StrongPass123' }
        });
        assert.equal(loginRes.status, 200);
        assert.equal(loginRes.data.user.id, signupRes.data.user.id);
    } finally {
        gmail.restore();
        restoreEnv();
    }
});

test('enforces email verification and blocks signup when REQUIRE_EMAIL_VERIFICATION is true', async () => {
    const restoreEnv = useGmailEnv({
        GMAIL_USER: 'kituifarm@gmail.com',
        GMAIL_OAUTH_CLIENT_ID: 'client-id',
        GMAIL_OAUTH_CLIENT_SECRET: 'client-secret',
        GMAIL_OAUTH_REFRESH_TOKEN: 'expired-refresh-token',
        REQUIRE_EMAIL_VERIFICATION: 'true',
        PUBLIC_APP_URL: 'https://monte-gg.github.io/kitui-farm'
    });
    const gmail = stubGmail({
        tokenStatus: 400,
        tokenBody: { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' }
    });
    try {
        const signupRes = await request('/api/auth/signup', {
            method: 'POST',
            body: {
                name: 'Strict Mode Buyer',
                email: 'strictmode@gmail.com',
                phone: '+254733333333',
                role: 'buyer',
                password: 'StrongPass123'
            }
        });
        assert.equal(signupRes.status, 502);
        assert.match(signupRes.data.error, /Gmail authorization failed/);

        const usersCount = await db.get('SELECT COUNT(*) AS count FROM users WHERE email = ?', ['strictmode@gmail.com']);
        const pendingCount = await db.get('SELECT COUNT(*) AS count FROM pending_signups');
        assert.equal(usersCount.count, 0);
        assert.equal(pendingCount.count, 0);
    } finally {
        gmail.restore();
        restoreEnv();
    }
});

test('uses verification link flow and completes signup when Gmail OAuth succeeds', async () => {
    const restoreEnv = useGmailEnv({
        GMAIL_USER: 'kituifarm@gmail.com',
        GMAIL_OAUTH_CLIENT_ID: 'client-id',
        GMAIL_OAUTH_CLIENT_SECRET: 'client-secret',
        GMAIL_OAUTH_REFRESH_TOKEN: 'valid-refresh-token',
        PUBLIC_APP_URL: 'https://monte-gg.github.io/kitui-farm'
    });
    const gmail = stubGmail({
        tokenStatus: 200,
        tokenBody: { access_token: 'gmail-valid-token' },
        sendStatus: 200,
        sendBody: { id: 'msg-verified-1' }
    });
    try {
        const signupRes = await request('/api/auth/signup', {
            method: 'POST',
            body: {
                name: 'Verified Flow Buyer',
                email: 'verifiedflow@gmail.com',
                phone: '+254744444444',
                role: 'buyer',
                password: 'StrongPass123',
                remember: true
            }
        });
        assert.equal(signupRes.status, 202);
        assert.equal(signupRes.data.verificationRequired, true);
        assert.equal(signupRes.data.email, 'verifiedflow@gmail.com');

        const pendingRow = await db.get('SELECT email FROM pending_signups WHERE email = ?', ['verifiedflow@gmail.com']);
        assert.equal(pendingRow.email, 'verifiedflow@gmail.com');
        const userBefore = await db.get('SELECT id FROM users WHERE email = ?', ['verifiedflow@gmail.com']);
        assert.equal(userBefore, undefined);

        const sendCall = gmail.calls.find(call => call.target.includes('gmail.googleapis.com/gmail/v1/users/me/messages/send'));
        assert.ok(sendCall?.body?.raw);
        const rawEmailText = Buffer.from(sendCall.body.raw, 'base64url').toString('utf8');
        const tokenMatch = rawEmailText.match(/email-verify\.html\?token=([a-f0-9]{64})/i);
        assert.ok(tokenMatch, 'verification email should include the 64-hex verification token');

        const verifyRes = await request('/api/auth/verify-email', {
            method: 'POST',
            body: { token: tokenMatch[1] }
        });
        assert.equal(verifyRes.status, 201);
        assert.equal(verifyRes.data.user.email, 'verifiedflow@gmail.com');
        assert.ok(verifyRes.data.token);
        assert.ok(verifyRes.cookie.startsWith('kitui_farm_session='));

        const pendingAfter = await db.get('SELECT COUNT(*) AS count FROM pending_signups');
        assert.equal(pendingAfter.count, 0);
    } finally {
        gmail.restore();
        restoreEnv();
    }
});

test('does not serve admin pages from the main app and restricts admin APIs to admin origins', async () => {
    for (const adminPage of ['/admin.html', '/admin-signin.html', '/admin-register.html', '/admin-profile.html', '/admin-chat.html', '/wallet-admin.html']) {
        assert.equal((await fetch(`${baseUrl}${adminPage}`)).status, 404);
    }

    const adminUser = await signup('buyer', 99);
    await db.run('INSERT INTO wallet_admins (user_id, created_at) VALUES (?, ?)', [adminUser.id, new Date().toISOString()]);

    const blockedMainOrigin = await fetch(`${baseUrl}/api/admin/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: baseUrl },
        body: JSON.stringify({ name: adminUser.name, email: adminUser.email, password: 'StrongPass123' })
    });
    assert.equal(blockedMainOrigin.status, 403);

    const blockedPublicOrigin = await fetch(`${baseUrl}/api/admin/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://monte-gg.github.io' },
        body: JSON.stringify({ name: adminUser.name, email: adminUser.email, password: 'StrongPass123' })
    });
    assert.equal(blockedPublicOrigin.status, 403);

    const adminOrigin = 'http://127.0.0.1:3001';
    const loginResponse = await fetch(`${baseUrl}/api/admin/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: adminOrigin },
        body: JSON.stringify({ name: adminUser.name, email: adminUser.email, password: 'StrongPass123' })
    });
    assert.equal(loginResponse.status, 200);
    assert.equal(loginResponse.headers.get('access-control-allow-origin'), adminOrigin);
    assert.equal(loginResponse.headers.get('set-cookie'), null);
    const loginData = await loginResponse.json();
    assert.equal(loginData.user.id, adminUser.id);
    assert.equal(loginData.user.role, 'admin');
    assert.match(loginData.token, /^[a-f0-9]{64}$/);

    const overviewResponse = await fetch(`${baseUrl}/api/admin/overview`, {
        headers: { origin: adminOrigin, authorization: `Bearer ${loginData.token}` }
    });
    assert.equal(overviewResponse.status, 200);
    assert.equal(overviewResponse.headers.get('access-control-allow-origin'), adminOrigin);
});

test('ProwlPay Collect -> Hold -> Release -> Withdraw and Refund lifecycle', async () => {
    const prowlpayCalls = [];
    const prowlpayFetch = async (url, init) => {
        const body = JSON.parse(init.body);
        prowlpayCalls.push({ url, body, auth: init.headers.Authorization });
        if (url.endsWith('/stk-push')) {
            return new Response(JSON.stringify({ success: true, transaction_id: 'PWP-STK-001' }), {
                status: 200, headers: { 'content-type': 'application/json' }
            });
        }
        if (url.endsWith('/b2c')) {
            return new Response(JSON.stringify({ success: true, transaction_id: `PWP-B2C-${prowlpayCalls.length}` }), {
                status: 200, headers: { 'content-type': 'application/json' }
            });
        }
        return new Response(JSON.stringify({ error: 'unexpected' }), { status: 404 });
    };

    const prevApiKey = process.env.PROWLPAY_API_KEY;
    const prevWebhookSecret = process.env.PROWLPAY_WEBHOOK_SECRET;
    const prevEnv = process.env.PROWLPAY_ENV;
    const prevFee = process.env.PROWLPAY_PLATFORM_FEE_PERCENT;
    process.env.PROWLPAY_API_KEY = 'pwp_test_secret_123';
    process.env.PROWLPAY_WEBHOOK_SECRET = 'pwp_whsec_test_456';
    process.env.PROWLPAY_ENV = 'sandbox';
    delete process.env.PROWLPAY_PLATFORM_FEE_PERCENT;

    const localApp = createApp({ dbPath: ':memory:', prowlpayFetch });
    const localServer = localApp.app.listen(0, '127.0.0.1');
    await new Promise(resolve => localServer.once('listening', resolve));
    const localBase = `http://127.0.0.1:${localServer.address().port}`;

    const req = async (p, { method = 'GET', body, cookie, headers = {} } = {}) => {
        const h = { ...headers };
        if (body !== undefined) h['content-type'] = 'application/json';
        if (cookie) h.cookie = cookie;
        const res = await fetch(`${localBase}${p}`, {
            method, headers: h, body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body))
        });
        return { status: res.status, data: res.status === 204 ? null : await res.json(), cookie: res.headers.get('set-cookie')?.split(';', 1)[0] };
    };

    try {
        const farmerRes = await req('/api/auth/signup', {
            method: 'POST',
            body: { name: 'Farmer Jane', email: 'farmerjane@gmail.com', phone: '+254711111111', role: 'farmer', password: 'StrongPass123' }
        });
        assert.equal(farmerRes.status, 201);
        const buyerRes = await req('/api/auth/signup', {
            method: 'POST',
            body: { name: 'Buyer John', email: 'buyerjohn@gmail.com', phone: '+254722222222', role: 'buyer', password: 'StrongPass123' }
        });
        assert.equal(buyerRes.status, 201);

        const listingRes = await req('/api/listings', {
            method: 'POST', cookie: farmerRes.cookie,
            body: { name: 'Kitui Mangoes', category: 'Fruits', quantity: 50, minimumOrder: 5, price: 100, location: 'Kitui Central', image: '' }
        });
        assert.equal(listingRes.status, 201);
        const listingId = listingRes.data.listing.id;

        // 1. Buyer pays via ProwlPay STK Push (Collect)
        const checkoutId = crypto.randomUUID();
        const payRes = await req('/api/pay', {
            method: 'POST', cookie: buyerRes.cookie,
            body: { checkoutId, items: [{ productId: listingId, quantity: 5 }], address: 'Kitui Town', phone: '0722222222' }
        });
        assert.equal(payRes.status, 201);
        assert.equal(payRes.data.status, 'pending');
        assert.equal(payRes.data.total, 500);
        assert.equal(prowlpayCalls[0].body.amount, 500);
        assert.equal(prowlpayCalls[0].body.phone, '254722222222');
        const orderId = payRes.data.orders[0].id;

        // 2. Webhook rejects bad signature
        const webhookPayload = JSON.stringify({
            event: 'payment.success',
            data: { reference: checkoutId, transaction_id: 'PWP-STK-001', mpesa_receipt_number: 'QWE123RTY4', status: 'completed' }
        });
        const badSig = await req('/api/prowlpay-webhook', {
            method: 'POST', body: webhookPayload, headers: { 'x-prowlpay-signature': 'deadbeef' }
        });
        assert.equal(badSig.status, 401);

        // 3. Valid webhook marks order Paid (Hold in escrow; farmer wallet NOT credited yet)
        const validSig = crypto.createHmac('sha256', process.env.PROWLPAY_WEBHOOK_SECRET).update(webhookPayload).digest('hex');
        const okWebhook = await req('/api/prowlpay-webhook', {
            method: 'POST', body: webhookPayload, headers: { 'x-prowlpay-signature': validSig }
        });
        assert.equal(okWebhook.status, 200);
        assert.equal(okWebhook.data.status, 'paid');

        // Duplicate webhook is ignored idempotently
        const dupWebhook = await req('/api/prowlpay-webhook', {
            method: 'POST', body: webhookPayload, headers: { 'x-prowlpay-signature': validSig }
        });
        assert.equal(dupWebhook.status, 200);
        assert.equal(dupWebhook.data.duplicate, true);

        const statusCheck = await req(`/api/pay/${checkoutId}/status`, { cookie: buyerRes.cookie });
        assert.equal(statusCheck.data.status, 'paid');
        assert.equal(statusCheck.data.mpesaReceipt, 'QWE123RTY4');
        assert.equal(statusCheck.data.orders[0].status, 'Paid');
        assert.equal(statusCheck.data.orders[0].payoutReleased, false);

        // 4. Confirm delivery -> Deducts default 3% fee (KES 15) and credits 97% (KES 485) to farmer wallet
        const confirm1 = await req('/api/confirm-delivery', {
            method: 'POST', cookie: buyerRes.cookie, body: { orderId }
        });
        assert.equal(confirm1.status, 200);
        assert.equal(confirm1.data.released, true);
        assert.equal(confirm1.data.platformFee, 15);
        assert.equal(confirm1.data.creditedAmount, 485);

        const confirm2 = await req('/api/confirm-delivery', {
            method: 'POST', cookie: buyerRes.cookie, body: { orderId }
        });
        assert.equal(confirm2.status, 200);
        assert.equal(confirm2.data.alreadyReleased, true);

        const farmerWallet = await req('/api/wallet', { cookie: farmerRes.cookie });
        assert.equal(farmerWallet.data.wallet.balance, 485);
        const payoutTx = farmerWallet.data.transactions.find(tx => tx.type === 'delivery_payout');
        assert.ok(payoutTx);
        assert.match(payoutTx.description, /Platform fee \(3%\) -KES 15\.00/);
        assert.match(payoutTx.description, /Net credited KES 485\.00/);

        // 5. Farmer withdrawal under KES 200 is rejected; KES 200+ succeeds with KES 0 withdrawal fee
        const tooSmallWithdraw = await req('/api/withdraw', {
            method: 'POST', cookie: farmerRes.cookie,
            body: { amount: 199, phone: '0711111111', idempotencyKey: crypto.randomUUID() }
        });
        assert.equal(tooSmallWithdraw.status, 400);
        assert.equal(tooSmallWithdraw.data.error, 'Minimum M-Pesa withdrawal is KES 200.');

        const withdrawRes = await req('/api/withdraw', {
            method: 'POST', cookie: farmerRes.cookie,
            body: { amount: 300, phone: '0711111111', idempotencyKey: crypto.randomUUID() }
        });
        assert.equal(withdrawRes.status, 201);
        assert.equal(withdrawRes.data.operation.status, 'completed');
        assert.equal(withdrawRes.data.operation.fee, 0);
        const farmerWalletAfter = await req('/api/wallet', { cookie: farmerRes.cookie });
        assert.equal(farmerWalletAfter.data.wallet.balance, 185);

        // 6. Second order refunded before release via ProwlPay B2C
        const checkout2 = crypto.randomUUID();
        const pay2 = await req('/api/pay', {
            method: 'POST', cookie: buyerRes.cookie,
            body: { checkoutId: checkout2, items: [{ productId: listingId, quantity: 5 }], address: 'Kitui Town', phone: '0722222222' }
        });
        assert.equal(pay2.status, 201);
        const order2Id = pay2.data.orders[0].id;
        const wh2 = JSON.stringify({ event: 'payment.success', data: { reference: checkout2, mpesa_receipt_number: 'QWE999ZZZ1', status: 'paid' } });
        const sig2 = crypto.createHmac('sha256', process.env.PROWLPAY_WEBHOOK_SECRET).update(wh2).digest('hex');
        assert.equal((await req('/api/prowlpay-webhook', { method: 'POST', body: wh2, headers: { 'x-prowlpay-signature': sig2 } })).status, 200);

        const refundRes = await req('/api/refund', {
            method: 'POST', cookie: farmerRes.cookie,
            body: { orderId: order2Id, reason: 'Buyer requested return' }
        });
        assert.equal(refundRes.status, 200);
        assert.equal(refundRes.data.refunded, true);
        assert.equal(refundRes.data.order.status, 'Refunded');
    } finally {
        await new Promise((resolve, reject) => localServer.close(err => err ? reject(err) : resolve()));
        await localApp.db.close();
        if (prevApiKey === undefined) delete process.env.PROWLPAY_API_KEY; else process.env.PROWLPAY_API_KEY = prevApiKey;
        if (prevWebhookSecret === undefined) delete process.env.PROWLPAY_WEBHOOK_SECRET; else process.env.PROWLPAY_WEBHOOK_SECRET = prevWebhookSecret;
        if (prevEnv === undefined) delete process.env.PROWLPAY_ENV; else process.env.PROWLPAY_ENV = prevEnv;
        if (prevFee === undefined) delete process.env.PROWLPAY_PLATFORM_FEE_PERCENT; else process.env.PROWLPAY_PLATFORM_FEE_PERCENT = prevFee;
    }
});
