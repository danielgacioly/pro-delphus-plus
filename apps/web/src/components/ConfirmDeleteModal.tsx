import { useState } from 'react'
import { Modal } from './Modal'
import { Button, Input } from './ui'

interface ConfirmDeleteModalProps {
  title: string
  description: string
  onConfirm: () => void
  onCancel: () => void
  isPending?: boolean
  error?: string | null
  /** Palavra que a pessoa digita pra liberar o botão (padrão: "excluir"). */
  confirmWord?: string
  /** Texto do botão de confirmar (padrão: "Excluir"). */
  confirmLabel?: string
}

export function ConfirmDeleteModal({
  title,
  description,
  onConfirm,
  onCancel,
  isPending,
  error,
  confirmWord = 'excluir',
  confirmLabel = 'Excluir',
}: ConfirmDeleteModalProps) {
  const [value, setValue] = useState('')
  const canConfirm = value.trim().toLowerCase() === confirmWord

  return (
    <Modal onClose={onCancel}>
      <div className="animate-scale-in w-full max-w-sm rounded-3xl bg-white p-5 shadow-xl">
        <h2 className="text-base font-semibold text-ink-900">{title}</h2>
        <p className="mt-1 text-sm text-neutral-600">{description}</p>
        {error && <p className="mt-3 text-sm text-danger-600">{error}</p>}
        <p className="mt-3 text-sm text-neutral-600">
          Para confirmar, digite <strong className="text-danger-600">{confirmWord}</strong> abaixo:
        </p>
        <Input
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            // Sem isto, Enter repetido enviaria a ação de novo antes da resposta.
            if (e.key === 'Enter' && canConfirm && !isPending && !e.repeat) onConfirm()
          }}
          className="mt-2"
        />
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" size="md" onClick={onCancel}>
            Cancelar
          </Button>
          <Button variant="danger" size="md" onClick={onConfirm} disabled={!canConfirm} isLoading={isPending}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
