import { useState } from 'react'
import type { ProductKind } from '@prodelphusplus/shared'
import { DecimalInput, Field, FormSection, Input, Select } from './ui'
import { useAuth } from '../context/AuthContext'
import { oldPriceLabel } from '../lib/catalogTranslation'
import type { ProductFormState } from './productForm.model'

const spanClass = {
  1: undefined,
  2: 'sm:col-span-2',
  3: 'sm:col-span-2 xl:col-span-3',
  4: 'sm:col-span-2 xl:col-span-4',
} as const

const fieldGrid = 'grid grid-cols-1 gap-x-4 gap-y-5 sm:grid-cols-2 xl:grid-cols-4'

export function ProductFieldSet({
  value,
  onChange,
  sectors,
}: {
  value: ProductFormState
  onChange: (patch: Partial<ProductFormState>) => void
  sectors: string[]
}) {
  const { user } = useAuth()
  const lang = user?.catalogLanguage ?? 'EN'
  const [sectorDraft, setSectorDraft] = useState('')
  const [sectorError, setSectorError] = useState('')
  const [videoDraft, setVideoDraft] = useState('')

  function addVideoLink(raw: string) {
    const typed = raw.trim()
    if (!typed || value.videoLinks.includes(typed)) {
      setVideoDraft('')
      return
    }
    onChange({ videoLinks: [...value.videoLinks, typed] })
    setVideoDraft('')
  }

  function removeVideoLink(link: string) {
    onChange({ videoLinks: value.videoLinks.filter((l) => l !== link) })
  }

  function addSector(raw: string) {
    const typed = raw.trim()
    if (!typed) return

    const match = sectors.find((s) => s.toLowerCase() === typed.toLowerCase())
    if (!match) {
      setSectorError('Setor não encontrado. Escolha um setor já existente.')
      return
    }
    if (value.sectors.includes(match)) {
      setSectorError('')
      setSectorDraft('')
      return
    }
    onChange({ sectors: [...value.sectors, match] })
    setSectorDraft('')
    setSectorError('')
  }

  function removeSector(s: string) {
    onChange({ sectors: value.sectors.filter((x) => x !== s) })
  }

  return (
    <>
      <div className={fieldGrid}>
        <Field label="SKU">
          <Input value={value.sku} onChange={(e) => onChange({ sku: e.target.value })} />
        </Field>
        <Field label="Nome" className={spanClass[2]}>
          <Input required value={value.name} onChange={(e) => onChange({ name: e.target.value })} />
        </Field>
        <Field label="Peso (kg, opcional)">
          <DecimalInput decimals={2} thousands={false} value={value.weightKg} onValueChange={(weightKg) => onChange({ weightKg })} />
        </Field>
        <Field label="Tipo">
          <Select value={value.kind} onChange={(e) => onChange({ kind: e.target.value as ProductKind })}>
            <option value="COMPLETE_MODEL">Modelo completo</option>
            <option value="COMPONENT">Componente / peça</option>
          </Select>
        </Field>
        <Field label="Setores" className={spanClass[3]}>
          <Input
            placeholder="Digite e aperte Enter para adicionar"
            list="sectors-datalist"
            value={sectorDraft}
            onChange={(e) => {
              setSectorDraft(e.target.value)
              if (sectorError) setSectorError('')
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                addSector(sectorDraft)
              }
            }}
          />
          {sectorError && <p className="mt-1.5 text-[12px] text-danger-600">{sectorError}</p>}
          {value.sectors.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {value.sectors.map((s) => (
                <span
                  key={s}
                  className="inline-flex items-center gap-1 rounded-full bg-neutral-500/10 px-2.5 py-0.5 text-[12px] font-medium text-neutral-700"
                >
                  {s}
                  <button
                    type="button"
                    onClick={() => removeSector(s)}
                    className="text-neutral-500 transition-colors hover:text-brand-600"
                    aria-label={`Remover setor ${s}`}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
        </Field>
        <datalist id="sectors-datalist">
          {sectors.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
        <Field label="Links de vídeo" className={spanClass[4]}>
          {value.videoLinks.length > 0 && (
            <ul className="mb-1.5 space-y-1">
              {value.videoLinks.map((link) => (
                <li
                  key={link}
                  className="flex items-center justify-between gap-2 rounded-lg bg-neutral-500/8 px-2.5 py-1.5 text-[12.5px] text-neutral-700"
                >
                  <span className="truncate">{link}</span>
                  <button
                    type="button"
                    onClick={() => removeVideoLink(link)}
                    className="shrink-0 text-neutral-500 transition-colors hover:text-brand-600"
                    aria-label={`Remover vídeo ${link}`}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
          )}
          <Input
            placeholder="Cole o link e aperte Enter para adicionar"
            value={videoDraft}
            onChange={(e) => setVideoDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                addVideoLink(videoDraft)
              }
            }}
          />
        </Field>
      </div>

      <FormSection title="Descrição (opcional)">
        <div className={fieldGrid}>
          <Field label="Em inglês" className={spanClass[2]}>
            <Input value={value.description} onChange={(e) => onChange({ description: e.target.value })} />
          </Field>
          <Field label="Em português" className={spanClass[2]}>
            <Input value={value.descriptionPt} onChange={(e) => onChange({ descriptionPt: e.target.value })} />
          </Field>
        </div>
      </FormSection>

      {value.kind === 'COMPLETE_MODEL' && (
        <FormSection title="Componentes do kit (opcional)">
          <div className={fieldGrid}>
            <Field label="Em inglês" className={spanClass[2]}>
              <Input
                placeholder="ex: Components: 1 MMT-0, 1 MMT-1"
                value={value.components}
                onChange={(e) => onChange({ components: e.target.value })}
              />
            </Field>
            <Field label="Em português" className={spanClass[2]}>
              <Input value={value.componentsPt} onChange={(e) => onChange({ componentsPt: e.target.value })} />
            </Field>
          </div>
        </FormSection>
      )}

      <FormSection
        title="Preços"
        description="Cada tabela é independente: mudar uma não muda as outras. Produto sem preço numa delas não pode ser orçado nela, mas continua visível no catálogo."
      >
        <div className={fieldGrid}>
          <Field label="Preço final BRL">
            <DecimalInput decimals={2} value={value.priceBRL} onValueChange={(priceBRL) => onChange({ priceBRL })} />
          </Field>
          <Field label="Preço final USD">
            <DecimalInput decimals={2} value={value.priceUSD} onValueChange={(priceUSD) => onChange({ priceUSD })} />
          </Field>
          <Field label="Preço final EUR">
            <DecimalInput decimals={2} value={value.priceEUR} onValueChange={(priceEUR) => onChange({ priceEUR })} />
          </Field>
          <Field label="Preço distribuidor BRL">
            <DecimalInput
              decimals={2}
              value={value.priceBRLDistributor}
              onValueChange={(priceBRLDistributor) => onChange({ priceBRLDistributor })}
            />
          </Field>
          <Field label="Preço distribuidor USD">
            <DecimalInput
              decimals={2}
              value={value.priceUSDDistributor}
              onValueChange={(priceUSDDistributor) => onChange({ priceUSDDistributor })}
            />
          </Field>
          <Field label="Preço Marketing Representative USD">
            <DecimalInput
              decimals={2}
              value={value.priceUSDMarketing}
              onValueChange={(priceUSDMarketing) => onChange({ priceUSDMarketing })}
            />
          </Field>
        </div>
      </FormSection>

      <FormSection
        title="Karl Storz (opcional)"
        description="O código sai no orçamento e no invoice quando a tabela escolhida é a Karl Storz."
      >
        <div className={fieldGrid}>
          <Field label="Código Karl Storz">
            <Input
              placeholder="ex: 27345A"
              value={value.karlStorzCode}
              onChange={(e) => onChange({ karlStorzCode: e.target.value })}
            />
          </Field>
          <Field label="Preço Karl Storz EUR">
            <DecimalInput
              decimals={2}
              value={value.priceEURKarlStorz}
              onValueChange={(priceEURKarlStorz) => onChange({ priceEURKarlStorz })}
            />
          </Field>
        </div>
      </FormSection>

      <FormSection
        title="Preços antigos"
        description="Tabela anterior, só para uso interno: aparecem na coluna Preços antigos da Tabela de Preços e viram o valor riscado na promoção do orçamento (só na tabela final, nunca na de distribuidor). O reajuste de preços não mexe neles."
      >
        <div className={fieldGrid}>
          <Field label={oldPriceLabel('BRL', lang)}>
            <DecimalInput decimals={2} value={value.oldPriceBRL} onValueChange={(oldPriceBRL) => onChange({ oldPriceBRL })} />
          </Field>
          <Field label={oldPriceLabel('USD', lang)}>
            <DecimalInput decimals={2} value={value.oldPriceUSD} onValueChange={(oldPriceUSD) => onChange({ oldPriceUSD })} />
          </Field>
          <Field label={oldPriceLabel('EUR', lang)}>
            <DecimalInput decimals={2} value={value.oldPriceEUR} onValueChange={(oldPriceEUR) => onChange({ oldPriceEUR })} />
          </Field>
        </div>
      </FormSection>
    </>
  )
}
