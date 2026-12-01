-- HALO: leads edit the WBS structure inside the L2 items they own ("My WBS structure" on the lead page).
-- Run after the earlier migrations (SQL Editor -> New query -> paste -> Run). Safe to run more than once.
--
-- Before: inside their own L2 a lead could only insert or delete rows flagged as proposals
-- (data ? 'pendingCR'), so renaming worked but renumbering (write under the new number, delete the old
-- row) and deleting did not. Now a lead can add, renumber and delete elements, work packages and tasks
-- anywhere inside an L2 they own, and nothing else:
--   * every row they write must really sit in that L2 (the id / wbsId / work package must match the l2
--     column, so a row can't claim one L2 while living in another),
--   * they can't delete their L2 row itself or hand its ownership to someone else,
--   * they can't create an L2 (owns_l2 needs the L2 row to already exist with them as owner),
--   * settings such as the phase list stay PM-only (unchanged).
-- Lead date changes still go through change requests in the app.

create or replace function public.in_own_l2(p_table text, p_id text, p_data jsonb, p_l2 text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.owns_l2(p_l2) and case p_table
    when 'wbs' then p_id = p_l2 or p_id like p_l2 || '.%'
    when 'work_packages' then p_data ->> 'wbsId' = p_l2 or p_data ->> 'wbsId' like p_l2 || '.%'
    when 'tasks' then exists (select 1 from public.work_packages w where w.id = p_data ->> 'wpId' and w.l2 = p_l2)
    else false
  end;
$$;
grant execute on function public.in_own_l2(text, text, jsonb, text) to authenticated;

do $$ declare t text; begin
  foreach t in array array['wbs', 'work_packages', 'tasks'] loop
    execute format('drop policy if exists %1$s_lead_insert on public.%1$s', t);
    execute format('drop policy if exists %1$s_lead_update on public.%1$s', t);
    execute format('drop policy if exists %1$s_lead_delete on public.%1$s', t);
    execute format('create policy %1$s_lead_insert on public.%1$s for insert to authenticated with check (public.in_own_l2(%2$L, id, data, l2))', t, t);
  end loop;
end $$;

create policy wbs_lead_update on public.wbs for update to authenticated
  using (public.owns_l2(l2))
  with check (public.in_own_l2('wbs', id, data, l2) and (id <> l2 or owner = auth.uid()::text));
create policy wbs_lead_delete on public.wbs for delete to authenticated
  using (public.owns_l2(l2) and id <> l2);

create policy work_packages_lead_update on public.work_packages for update to authenticated
  using (public.owns_l2(l2)) with check (public.in_own_l2('work_packages', id, data, l2));
create policy work_packages_lead_delete on public.work_packages for delete to authenticated
  using (public.owns_l2(l2));

create policy tasks_lead_update on public.tasks for update to authenticated
  using (public.owns_l2(l2)) with check (public.in_own_l2('tasks', id, data, l2));
create policy tasks_lead_delete on public.tasks for delete to authenticated
  using (public.owns_l2(l2));
