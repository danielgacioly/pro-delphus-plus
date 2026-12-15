import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { getErrorMessage } from '../lib/api'
import { AuthLayout, AuthNotice } from '../components/AuthLayout'
import { Button, Field, Input } from '../components/ui'

export function Login() {
  const { login } = useAuth()
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [rememberMe, setRememberMe] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setSubmitting(true)
    try {
      await login(email, password, rememberMe)
      navigate('/')
    } catch (err) {
      setError(getErrorMessage(err, 'E-mail ou senha inválidos.'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <AuthLayout
      headline={
        <>
          Simuladores cirúrgicos,
          <br />
          do orçamento à exportação.
        </>
      }
      tagline="Tabela de preços, catálogo de produtos e geração de documentos em um único lugar."
      title="Bem-vindo de volta"
      subtitle="Entre com sua conta do Pro Delphus+."
      footnote={
        <span>
          De Olinda para <strong className="font-semibold text-white/75">68 países</strong>
        </span>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && <AuthNotice tone="error">{error}</AuthNotice>}

        <Field label="E-mail">
          <Input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>

        <div>
          {/* Sem link de recuperação: quem esquece a senha pede a um admin, que
              define uma nova pelo painel de contas. */}
          <label htmlFor="login-password" className="mb-1.5 block text-[13px] font-medium text-ink-800">
            Senha
          </label>
          <Input
            id="login-password"
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>

        <label className="flex cursor-pointer items-center gap-2 text-[13px] text-neutral-700">
          <input
            type="checkbox"
            checked={rememberMe}
            onChange={(e) => setRememberMe(e.target.checked)}
            className="h-3.5 w-3.5 accent-brand-600"
          />
          Lembrar de mim por 30 dias
        </label>

        <Button type="submit" variant="primary" size="lg" disabled={submitting} className="h-10 w-full">
          {submitting ? 'Entrando…' : 'Entrar'}
        </Button>

        <p className="pt-1 text-center text-[13px] text-neutral-600">
          Ainda não tem conta?{' '}
          <Link to="/cadastro" className="font-medium text-brand-600 hover:underline">
            Solicitar acesso
          </Link>
        </p>
      </form>
    </AuthLayout>
  )
}
