// Adapted from the free BoardUI Select. See public/licenses/BoardUI.txt.
// Keep the portal inside an open native dialog so it participates in the same focus scope.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { UNSAFE_PortalProvider } from 'react-aria/PortalProvider'
import { Button, Label, ListBox, ListBoxItem, Popover, Select, SelectValue } from 'react-aria-components'
import { ChevronDown, Check } from 'lucide-react'
import { gsap } from 'gsap'
import './picker.css'

export type Choice<T extends string> = {
  id: T
  label: string
  icon?: ReactNode
  detail?: string
  meta?: string
}

type PickerProps<T extends string> = {
  label: string
  value: T
  onChange: (value: T) => void
  choices: Choice<T>[]
  disabled?: boolean
  kind?: 'market' | 'channel' | 'field' | 'language'
  short?: string
  icon?: ReactNode
}

// React Bits AnimatedContent, mount-only variant for the inside of a positioned
// menu. No scroll listeners or per-row delays. See public/licenses/ReactBits.txt.
function AnimatedContent({ side, children }: { side: string | null; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !side || !el.isConnected) return
    const motion = gsap.matchMedia()
    motion.add('(prefers-reduced-motion: no-preference)', () => {
      gsap.fromTo(
        el,
        { y: side === 'top' ? 5 : -5, scale: 0.985, opacity: 0.4 },
        {
          y: 0,
          scale: 1,
          opacity: 1,
          duration: 0.16,
          ease: 'power2.out',
          clearProps: 'transform,opacity',
        },
      )
    })
    return () => motion.revert()
  }, [side])
  return (
    <div className="rx-surface" ref={ref}>
      {children}
    </div>
  )
}

export function Picker<T extends string>({
  label,
  value,
  choices,
  onChange,
  disabled,
  kind = 'field',
  short,
  icon,
}: PickerProps<T>) {
  const trigger = useRef<HTMLButtonElement>(null)
  const popup = useRef<HTMLElement>(null)
  const [open, setOpen] = useState(false)
  const [layer, setLayer] = useState<HTMLElement>()
  const toggling = useRef(false)
  const selection = choices.find((c) => c.id === value)
  const rich = kind === 'market' || kind === 'channel'
  // Nonmodal lists allow moving between adjacent pickers with a single press.
  useEffect(() => {
    if (!open) return
    const outside = (e: PointerEvent) => {
      if (!(e.target instanceof Node) || popup.current?.contains(e.target)) return
      // React Aria may close on blur and then reopen on the same pointer press.
      toggling.current = !!trigger.current?.contains(e.target)
      if (toggling.current)
        requestAnimationFrame(() => {
          toggling.current = false
        })
      setOpen(false)
    }
    document.addEventListener('pointerdown', outside, true)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
    }
  }, [open])
  return (
    <UNSAFE_PortalProvider getContainer={() => layer ?? document.body}>
      <Select
        value={value}
        isDisabled={disabled}
        isOpen={open}
        onOpenChange={(next) => {
          if (next && toggling.current) {
            toggling.current = false
            return
          }
          if (next)
            setLayer(trigger.current?.closest('dialog')?.querySelector<HTMLElement>('.rx-layer') ?? undefined)
          setOpen(next)
        }}
        onChange={(key) => {
          const choice = choices.find((c) => c.id === key)
          if (choice && choice.id !== value) onChange(choice.id)
        }}
        className={'rx-picker rx-' + kind}
      >
        <Label className="rx-visually-hidden">{label}</Label>
        <Button
          onKeyDown={() => {
            toggling.current = false
          }}
          ref={trigger}
          className={'rx-trigger' + (kind === 'language' ? ' lang' : '')}
        >
          <SelectValue className="rx-value">
            {() => (
              <>
                {rich ? (
                  <span style={{ display: 'inline-flex' }} title={label + ' · ' + selection?.label}>
                    {selection?.icon}
                  </span>
                ) : (
                  (icon ?? selection?.icon)
                )}
                <span className="rx-name">{short ?? selection?.label}</span>
              </>
            )}
          </SelectValue>
          <ChevronDown className="rx-caret" aria-hidden />
        </Button>
        <Popover
          ref={popup}
          placement={kind === 'language' ? 'bottom end' : 'bottom start'}
          offset={7}
          containerPadding={10}
          shouldFlip
          isNonModal
          className={'rx-popup rx-' + kind}
        >
          {({ placement }) => (
            <AnimatedContent side={placement}>
              {rich && (
                <div className="rx-heading" aria-hidden="true">
                  {label}
                </div>
              )}
              <ListBox className="rx-list">
                {choices.map((c) => (
                  <ListBoxItem
                    id={c.id}
                    key={c.id}
                    textValue={c.label}
                    aria-label={[c.label, c.detail, c.meta].filter(Boolean).join(', ')}
                    className="rx-option"
                  >
                    {({ isSelected }) => (
                      <>
                        {c.icon && <span className="rx-icon">{c.icon}</span>}
                        <span className="rx-copy">
                          <span>{c.label}</span>
                          {c.detail && <span>{c.detail}</span>}
                        </span>
                        {c.meta && <span className="rx-meta">{c.meta}</span>}
                        <span className="rx-tick">{isSelected && <Check aria-hidden />}</span>
                      </>
                    )}
                  </ListBoxItem>
                ))}
              </ListBox>
            </AnimatedContent>
          )}
        </Popover>
      </Select>
    </UNSAFE_PortalProvider>
  )
}
