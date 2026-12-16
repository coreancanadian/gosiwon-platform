-- ============================================================================
-- Hosts can delete a listing; we keep the record.
--
-- "Deleting" sets archived_at. The listing leaves the public site and the
-- host's dashboard, but the row, rooms, photos and past inquiries all stay, so
-- when someone else takes over the same place the operator can check their
-- business registration and hand the listing to them.
--
-- Also adds reject_property_claim: RLS only lets a claimant update their own
-- claim, so an admin pressing Reject changed nothing.
--
-- Written to be re-runnable.
-- ============================================================================

alter table public.properties
  add column if not exists archived_at timestamptz;

comment on column public.properties.archived_at is
  'Set when the host deleted the listing. Hidden everywhere but the admin list.';

-- An archived listing can never be public, whatever the app does.
alter table public.properties
  drop constraint if exists properties_archived_not_published;
alter table public.properties
  add constraint properties_archived_not_published
  check (archived_at is null or not is_published);

-- The row must survive, so hosts can no longer remove it outright.
drop policy if exists "owner deletes own property" on public.properties;

-- ---------------------------------------------------------------------------
-- Admin: hand an archived listing to a (new) host and bring it back.
-- It returns unpublished, so the host checks prices and photos first.
-- ---------------------------------------------------------------------------
create or replace function public.resume_archived_property(
  p_property_id uuid,
  p_owner_email text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_new_owner uuid;
  v_old_owner uuid;
begin
  if not exists (
    select 1 from public.profiles
     where id = auth.uid() and role = 'admin'
  ) then
    raise exception 'admin_only';
  end if;

  select u.id into v_new_owner
    from auth.users u
    join public.profiles p on p.id = u.id
   where lower(u.email) = lower(trim(p_owner_email))
     and u.email_confirmed_at is not null;
  if v_new_owner is null then
    raise exception 'no_such_account';
  end if;

  select owner_id into v_old_owner
    from public.properties
   where id = p_property_id and archived_at is not null
     for update;
  if not found then
    raise exception 'not_archived';
  end if;

  update public.properties
     set owner_id     = v_new_owner,
         claim_status = 'claimed',
         archived_at  = null,
         is_published = false,
         updated_at   = now()
   where id = p_property_id;

  -- Keep a record of the handover, the same way an approved claim does.
  if v_new_owner <> v_old_owner then
    insert into public.property_claims
      (property_id, claimant_id, status, evidence, reviewer_id, reviewed_at)
    values
      (p_property_id, v_new_owner, 'approved',
       'Deleted listing handed over by the operator', auth.uid(), now())
    on conflict (property_id, claimant_id) do update
      set status = 'approved', reviewer_id = auth.uid(), reviewed_at = now();
  end if;

  update public.profiles
     set role = 'owner'
   where id = v_new_owner and role = 'tenant';
end;
$$;

revoke all on function public.resume_archived_property(uuid, text) from public, anon;
grant execute on function public.resume_archived_property(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Admin: reject a claim.
-- ---------------------------------------------------------------------------
create or replace function public.reject_property_claim(
  p_claim_id uuid,
  p_note text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_property_id uuid;
begin
  if not exists (
    select 1 from public.profiles
     where id = auth.uid() and role = 'admin'
  ) then
    raise exception 'Only an admin can reject a claim';
  end if;

  update public.property_claims
     set status = 'rejected', reviewer_id = auth.uid(),
         review_note = p_note, reviewed_at = now()
   where id = p_claim_id and status = 'pending'
  returning property_id into v_property_id;

  if v_property_id is null then
    raise exception 'No pending claim with that id';
  end if;

  -- Put the listing back in play if nobody else is waiting on it.
  update public.properties
     set claim_status = 'unclaimed'
   where id = v_property_id
     and claim_status = 'pending'
     and not exists (
       select 1 from public.property_claims
        where property_id = v_property_id and status = 'pending'
     );
end;
$$;

revoke all on function public.reject_property_claim(uuid, text) from public, anon;
grant execute on function public.reject_property_claim(uuid, text) to authenticated;
