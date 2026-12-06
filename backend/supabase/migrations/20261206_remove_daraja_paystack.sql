-- KITUI FARM: Remove legacy Daraja & Paystack records/channels from the database
-- Run this in Supabase Dashboard -> SQL Editor -> New query.
-- User accounts, wallet balances, orders, and ProwlPay records are preserved.

begin;

-- 1. Remove legacy Paystack & Daraja wallet operations
delete from public.wallet_operations
where channel in (
    'mpesa_stk',
    'mpesa',
    'mpesa_b2c',
    'paystack_mpesa',
    'paystack_pesalink',
    'paystack_mpesa_transfer',
    'daraja_b2c'
);

-- 2. Remove legacy Paystack & Daraja wallet transaction entries
delete from public.wallet_transactions
where channel in (
    'mpesa_stk',
    'mpesa',
    'mpesa_b2c',
    'paystack_mpesa',
    'paystack_pesalink',
    'paystack_mpesa_transfer',
    'daraja_b2c'
);

-- 3. Remove legacy bank/airtel saved payment methods (M-Pesa numbers are kept for ProwlPay)
delete from public.wallet_payment_methods
where kind in ('bank', 'airtel');

commit;
