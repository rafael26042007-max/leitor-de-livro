// =====================================================================
// CONFIGURAÇÃO DO SUPABASE
// Pegue os dois valores em: Supabase → seu projeto → Project Settings → API
// (ou no botão "Connect"). Veja o passo a passo em SUPABASE.md.
//
// Estes valores SÃO PÚBLICOS por natureza: qualquer app web mostra eles no
// navegador. Quem protege os dados são as regras de acesso do banco
// (supabase/schema.sql). NUNCA coloque aqui a chave "service_role" / "secret".
//
// Enquanto estiverem vazios, o app funciona só no modo local (sem login).
// =====================================================================
export const SUPABASE_URL = 'https://nmjjijosbeqolfsafxql.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_5FQOfu9XxqK3MPotNpGuYA_gCMuxbfl'; // chave pública (publishable)
