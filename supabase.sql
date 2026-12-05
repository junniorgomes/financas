-- Minhas Finanças: rode isto uma vez no Supabase (SQL Editor → New query → Run).
create table if not exists public.registros (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null,
  tipo text not null check (tipo in ('config', 'lanc', 'mov')),
  dados jsonb not null,
  atualizado_em timestamptz not null default now(),
  primary key (user_id, id)
);

alter table public.registros enable row level security;

-- Só usuários logados acessam a tabela pela API (anônimos, não).
revoke all on public.registros from anon;
grant select, insert, update, delete on public.registros to authenticated;

-- Cada pessoa só vê e mexe nos próprios registros.
drop policy if exists "ler os meus" on public.registros;
drop policy if exists "criar os meus" on public.registros;
drop policy if exists "alterar os meus" on public.registros;
drop policy if exists "apagar os meus" on public.registros;
create policy "ler os meus" on public.registros for select to authenticated using (auth.uid() = user_id);
create policy "criar os meus" on public.registros for insert to authenticated with check (auth.uid() = user_id);
create policy "alterar os meus" on public.registros for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "apagar os meus" on public.registros for delete to authenticated using (auth.uid() = user_id);

-- ===== Fotos das notas do caixa de obra (05/12/2026) =====
-- Espaço PRIVADO "notas": cada pessoa só vê a própria pasta (pasta = id do login).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('notas', 'notas', false, 5242880, array['image/jpeg'])
on conflict (id) do nothing;
create policy "notas: ler as minhas" on storage.objects for select to authenticated
  using (bucket_id = 'notas' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "notas: enviar as minhas" on storage.objects for insert to authenticated
  with check (bucket_id = 'notas' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "notas: trocar as minhas" on storage.objects for update to authenticated
  using (bucket_id = 'notas' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'notas' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "notas: apagar as minhas" on storage.objects for delete to authenticated
  using (bucket_id = 'notas' and (storage.foldername(name))[1] = auth.uid()::text);
