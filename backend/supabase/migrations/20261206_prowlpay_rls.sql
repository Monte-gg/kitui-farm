-- KITUI FARM: ProwlPay M-Pesa Escrow Columns + Strict Row Level Security (RLS)
-- Run this in Supabase Dashboard -> SQL Editor -> New query.

-- ---------------------------------------------------------------------------
-- 1. Add ProwlPay collection, escrow, and refund tracking columns
-- ---------------------------------------------------------------------------

alter table public.checkout_requests
    add column if not exists payment_provider text not null default 'wallet',
    add column if not exists payment_status text not null default 'completed',
    add column if not exists provider_reference text,
    add column if not exists mpesa_receipt text,
    add column if not exists payer_phone text not null default '',
    add column if not exists amount_cents integer not null default 0,
    add column if not exists updated_at text;

create unique index if not exists idx_checkout_requests_provider_ref
    on public.checkout_requests (provider_reference)
    where provider_reference is not null;

alter table public.orders
    add column if not exists mpesa_receipt text,
    add column if not exists payout_released integer not null default 0,
    add column if not exists payout_released_at text,
    add column if not exists refund_reference text,
    add column if not exists refunded_at text;

-- ---------------------------------------------------------------------------
-- 2. Enable Row Level Security (RLS) on ALL order and wallet tables
-- ---------------------------------------------------------------------------

alter table public.checkout_requests enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.order_delivery_updates enable row level security;
alter table public.order_return_requests enable row level security;
alter table public.wallet_accounts enable row level security;
alter table public.wallet_transactions enable row level security;
alter table public.wallet_operations enable row level security;
alter table public.wallet_payment_methods enable row level security;
alter table public.wallet_admins enable row level security;
alter table public.wallet_schema_migrations enable row level security;

-- ---------------------------------------------------------------------------
-- 3. Strict Read-Only RLS Policies for authenticated users
--
-- IMPORTANT: There are intentionally NO INSERT, UPDATE, or DELETE policies
-- for `anon` or `authenticated` roles on any order or wallet table.
-- Only the Render backend (using SUPABASE_SERVICE_ROLE_KEY / DATABASE_URL,
-- which bypasses RLS) can create or modify payment statuses, wallet balances,
-- operations, and transactions.
-- ---------------------------------------------------------------------------

-- checkout_requests: buyers can only read their own checkout requests
drop policy if exists "buyers_read_own_checkout_requests" on public.checkout_requests;
create policy "buyers_read_own_checkout_requests"
    on public.checkout_requests
    for select
    to authenticated
    using (buyer_id = auth.uid()::text);

-- orders: buyers read their own orders; farmers read orders containing their listings
drop policy if exists "buyers_and_farmers_read_own_orders" on public.orders;
create policy "buyers_and_farmers_read_own_orders"
    on public.orders
    for select
    to authenticated
    using (
        buyer_id = auth.uid()::text
        or exists (
            select 1 from public.order_items
            where order_items.order_id = orders.id
              and order_items.farmer_id = auth.uid()::text
        )
    );

-- order_items: buyers read items in their own orders; farmers read their own listing items
drop policy if exists "buyers_and_farmers_read_own_order_items" on public.order_items;
create policy "buyers_and_farmers_read_own_order_items"
    on public.order_items
    for select
    to authenticated
    using (
        farmer_id = auth.uid()::text
        or exists (
            select 1 from public.orders
            where orders.id = order_items.order_id
              and orders.buyer_id = auth.uid()::text
        )
    );

-- order_delivery_updates: buyers and farmers read updates for their own orders
drop policy if exists "buyers_and_farmers_read_own_delivery_updates" on public.order_delivery_updates;
create policy "buyers_and_farmers_read_own_delivery_updates"
    on public.order_delivery_updates
    for select
    to authenticated
    using (
        exists (
            select 1 from public.orders
            where orders.id = order_delivery_updates.order_id
              and (
                  orders.buyer_id = auth.uid()::text
                  or exists (
                      select 1 from public.order_items
                      where order_items.order_id = orders.id
                        and order_items.farmer_id = auth.uid()::text
                  )
              )
        )
    );

-- order_return_requests: buyers and farmers read return requests for their own orders
drop policy if exists "buyers_and_farmers_read_own_return_requests" on public.order_return_requests;
create policy "buyers_and_farmers_read_own_return_requests"
    on public.order_return_requests
    for select
    to authenticated
    using (
        buyer_id = auth.uid()::text
        or exists (
            select 1 from public.order_items
            where order_items.order_id = order_return_requests.order_id
              and order_items.farmer_id = auth.uid()::text
        )
    );

-- wallet_accounts: users can only read their own wallet balance
drop policy if exists "users_read_own_wallet_account" on public.wallet_accounts;
create policy "users_read_own_wallet_account"
    on public.wallet_accounts
    for select
    to authenticated
    using (user_id = auth.uid()::text);

-- wallet_transactions: users can only read their own wallet transactions
drop policy if exists "users_read_own_wallet_transactions" on public.wallet_transactions;
create policy "users_read_own_wallet_transactions"
    on public.wallet_transactions
    for select
    to authenticated
    using (user_id = auth.uid()::text);

-- wallet_operations: users can only read their own deposit/withdrawal operations
drop policy if exists "users_read_own_wallet_operations" on public.wallet_operations;
create policy "users_read_own_wallet_operations"
    on public.wallet_operations
    for select
    to authenticated
    using (user_id = auth.uid()::text);

-- wallet_payment_methods: users can only read their own saved payment methods
drop policy if exists "users_read_own_wallet_payment_methods" on public.wallet_payment_methods;
create policy "users_read_own_wallet_payment_methods"
    on public.wallet_payment_methods
    for select
    to authenticated
    using (user_id = auth.uid()::text);

-- wallet_admins & wallet_schema_migrations: locked down completely (no client policies)
