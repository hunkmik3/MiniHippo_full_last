-- ===================================================================
-- Mini Hippo TOEIC — bảng riêng cho module TOEIC (bài tập + từ vựng theo buổi).
-- Chạy 1 lần trước khi dùng /api/toeic/*. Chạy lại nhiều lần vẫn an toàn.
-- Học viên TOEIC nằm trong bảng users: course = 'TOEIC', learning_program = 'toeic',
-- assigned_class_id = id lớp trong toeic_classes (mỗi học viên 1 lớp).
-- ===================================================================

create extension if not exists pgcrypto;

create or replace function public.set_current_timestamp_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------- Lớp ----------
create table if not exists public.toeic_classes (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  teacher_name text,
  notes text,
  status text not null default 'active' check (status in ('active', 'archived')),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- Kho nội dung dùng chung cho mọi lớp ----------
-- kind = 'exercise' (bài tập) | 'vocab' (bộ từ vựng). Cấu trúc data: server/api/toeic/_content.js
create table if not exists public.toeic_contents (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('exercise', 'vocab')),
  title text not null,
  session_number integer check (session_number is null or session_number > 0),
  status text not null default 'draft' check (status in ('draft', 'published')),
  item_count integer not null default 0,
  data jsonb not null default '{}'::jsonb,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_toeic_contents_kind_session
  on public.toeic_contents(kind, session_number, created_at);

-- ---------- Giao nội dung cho lớp ----------
create table if not exists public.toeic_assignments (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.toeic_classes(id) on delete cascade,
  content_id uuid not null references public.toeic_contents(id) on delete cascade,
  opens_at timestamptz,
  due_at timestamptz,
  is_extra boolean not null default false,   -- "Làm thêm": không tính deadline và tỷ lệ đúng
  assigned_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (class_id, content_id)
);
create index if not exists idx_toeic_assignments_content on public.toeic_assignments(content_id);

-- ---------- Bài đã nộp + điểm game ----------
create table if not exists public.toeic_results (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  class_id uuid references public.toeic_classes(id) on delete set null,
  content_id uuid references public.toeic_contents(id) on delete set null,
  kind text not null check (kind in ('exercise', 'match', 'spell', 'listen')),
  content_title text,
  correct integer not null default 0,
  total integer not null default 0,
  is_late boolean not null default false,
  is_extra boolean not null default false,
  answers jsonb not null default '{}'::jsonb,
  duration_seconds integer,
  client_submission_id text,                 -- chống nộp trùng khi mạng chập chờn
  submitted_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_toeic_results_user on public.toeic_results(user_id, submitted_at);
create index if not exists idx_toeic_results_class on public.toeic_results(class_id, kind, submitted_at);
create index if not exists idx_toeic_results_content on public.toeic_results(content_id);
create unique index if not exists idx_toeic_results_client_submission
  on public.toeic_results(user_id, client_submission_id);

-- ---------- Tự cập nhật updated_at + khoá truy cập trực tiếp (chỉ API máy chủ đọc/ghi) ----------
do $$
declare t text;
begin
  foreach t in array array['toeic_classes', 'toeic_contents', 'toeic_assignments', 'toeic_results'] loop
    execute format('drop trigger if exists trg_%s_updated_at on public.%I', t, t);
    execute format('create trigger trg_%s_updated_at before update on public.%I
      for each row execute function public.set_current_timestamp_updated_at()', t, t);
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- Báo PostgREST đọc lại cấu trúc bảng (dùng được ngay).
notify pgrst, 'reload schema';
