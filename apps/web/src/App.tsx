import { Fragment, type ReactNode } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { ProtectedRoute } from './components/ProtectedRoute'
import { Layout } from './components/Layout'
import { Login } from './pages/Login'
import { Register } from './pages/Register'
import { Home } from './pages/Home'
import { Account } from './pages/Account'
import { MyDesk } from './pages/MyDesk'
import { Neo } from './pages/Neo'
import { PriceTable } from './pages/PriceTable'
import { Products } from './pages/Products'
import { Clients } from './pages/Clients'
import { ClientDetail } from './pages/ClientDetail'
import { Quotes } from './pages/Quotes'
import { NewQuote } from './pages/NewQuote'
import { NewRentalQuote } from './pages/NewRentalQuote'
import { Orders } from './pages/Orders'
import { NewOrder } from './pages/NewOrder'
import { OrderDetail } from './pages/OrderDetail'
import { Stats } from './pages/Stats'
import { Library } from './pages/Library'
import { AdminPanel } from './pages/admin/AdminPanel'
import { AdminSectors } from './pages/admin/Sectors'
import { NewSector } from './pages/admin/NewSector'

/**
 * Remonta a tela a cada navegação, mesmo para a mesma URL: clicar em "Novo
 * orçamento" estando num orçamento novo (ou num rascunho retomado) precisa
 * começar em branco, e sem isso o React reaproveitaria o estado da tela.
 */
function RemountOnNavigate({ children }: { children: ReactNode }) {
  const { key } = useLocation()
  return <Fragment key={key}>{children}</Fragment>
}

function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/cadastro" element={<Register />} />

      <Route element={<ProtectedRoute />}>
        <Route element={<Layout />}>
          <Route path="/" element={<Home />} />
          <Route path="/precos" element={<PriceTable />} />
          <Route path="/produtos" element={<Products />} />
          <Route path="/clientes" element={<Clients />} />
          <Route path="/clientes/:id" element={<ClientDetail />} />
          <Route path="/orcamentos" element={<Quotes />} />
          <Route path="/orcamentos/novo" element={<RemountOnNavigate><NewQuote /></RemountOnNavigate>} />
          <Route path="/orcamentos/:id/editar" element={<NewQuote />} />
          <Route path="/orcamentos/aluguel/novo" element={<RemountOnNavigate><NewRentalQuote /></RemountOnNavigate>} />
          <Route path="/orcamentos/aluguel/:id/editar" element={<NewRentalQuote />} />
          <Route path="/pedidos" element={<Orders />} />
          <Route path="/pedidos/novo" element={<RemountOnNavigate><NewOrder /></RemountOnNavigate>} />
          <Route path="/pedidos/:id" element={<OrderDetail />} />
          <Route path="/pedidos/:id/editar" element={<NewOrder />} />
          <Route path="/minha-conta" element={<Account />} />
          <Route path="/minha-pro-delphus" element={<MyDesk />} />
          <Route path="/biblioteca" element={<Library />} />
          <Route path="/neo" element={<Neo />} />

          <Route element={<ProtectedRoute allowedRoles={['ADMIN']} />}>
            <Route path="/admin/painel" element={<AdminPanel />} />
            {/* Endereço antigo (a página se chamava Contas): favoritos continuam funcionando. */}
            <Route path="/admin/contas" element={<Navigate to="/admin/painel" replace />} />
            <Route path="/admin/setores" element={<AdminSectors />} />
            <Route path="/admin/setores/novo" element={<NewSector />} />
            <Route path="/admin/metricas" element={<Stats />} />
          </Route>
        </Route>
      </Route>
    </Routes>
  )
}

export default App
