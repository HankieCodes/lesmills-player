import { Menu as BaseMenu } from "@base-ui/react/menu";
import { Slider as BaseSlider } from "@base-ui/react/slider";
import type { ReactNode } from "react";

interface MenuItemProps {
  children: ReactNode;
  onSelect: () => void;
  checked?: boolean;
  disabled?: boolean;
  title?: string;
  closeOnSelect?: boolean;
}

interface MenuSubmenuProps {
  label: ReactNode;
  children: ReactNode;
  disabled?: boolean;
}

function sliderNumber(value: number | number[]): number {
  return Array.isArray(value) ? (value[0] ?? 0) : value;
}

/**
 * Base UI-backed menus. The wrappers keep the small call-site API used by the tiles while
 * inheriting Base UI's roving focus, keyboard handling, typeahead and submenu behaviour.
 * Submenu triggers open on hover and close when the pointer leaves, with a small delay so
 * moving between a trigger and its flyout does not flicker.
 */

export function DropdownMenu({
  label,
  title,
  align = "end",
  className = "",
  onOpenChange,
  children,
}: {
  label: ReactNode;
  title?: string;
  align?: "start" | "end";
  className?: string;
  onOpenChange?: (open: boolean) => void;
  children: ReactNode;
}) {
  return (
    <BaseMenu.Root onOpenChange={onOpenChange}>
      <BaseMenu.Trigger className={className} title={title} aria-label={title}>
        {label}
      </BaseMenu.Trigger>
      <BaseMenu.Portal>
        <BaseMenu.Positioner className="menu-positioner" side="bottom" align={align} sideOffset={4} collisionPadding={4}>
          <BaseMenu.Popup className="menu-panel">{children}</BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  );
}

export function MenuSeparator() {
  return <BaseMenu.Separator className="menu-separator" />;
}

export function MenuItem({ children, onSelect, checked, disabled = false, title, closeOnSelect = true }: MenuItemProps) {
  if (checked === undefined) {
    return (
      <BaseMenu.Item className="menu-item" disabled={disabled} title={title} closeOnClick={closeOnSelect} onClick={() => onSelect()}>
        <span className="menu-check" />
        <span className="menu-item-label">{children}</span>
      </BaseMenu.Item>
    );
  }
  return (
    <BaseMenu.CheckboxItem
      className="menu-item"
      checked={checked}
      onCheckedChange={() => onSelect()}
      closeOnClick={closeOnSelect}
      disabled={disabled}
      title={title}
    >
      <span className="menu-check">
        <BaseMenu.CheckboxItemIndicator>✓</BaseMenu.CheckboxItemIndicator>
      </span>
      <span className="menu-item-label">{children}</span>
    </BaseMenu.CheckboxItem>
  );
}

export function MenuRadioGroup({ value, onValueChange, children }: { value: string; onValueChange: (value: string) => void; children: ReactNode }) {
  return (
    <BaseMenu.RadioGroup value={value} onValueChange={(next) => onValueChange(String(next))}>
      {children}
    </BaseMenu.RadioGroup>
  );
}

export function MenuRadioItem({ value, children, disabled = false, title }: { value: string; children: ReactNode; disabled?: boolean; title?: string }) {
  return (
    <BaseMenu.RadioItem className="menu-item" value={value} closeOnClick disabled={disabled} title={title}>
      <span className="menu-check">
        <BaseMenu.RadioItemIndicator>✓</BaseMenu.RadioItemIndicator>
      </span>
      <span className="menu-item-label">{children}</span>
    </BaseMenu.RadioItem>
  );
}

export function MenuSubmenu({ label, children, disabled = false }: MenuSubmenuProps) {
  return (
    <BaseMenu.SubmenuRoot disabled={disabled}>
      <BaseMenu.SubmenuTrigger className="menu-item" openOnHover delay={100} closeDelay={150}>
        <span className="menu-check" />
        <span className="menu-item-label">{label}</span>
        <span className="menu-arrow">›</span>
      </BaseMenu.SubmenuTrigger>
      <BaseMenu.Portal>
        <BaseMenu.Positioner className="menu-positioner" side="right" align="start" sideOffset={4} collisionPadding={4}>
          <BaseMenu.Popup className="menu-panel menu-submenu">{children}</BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.SubmenuRoot>
  );
}

/** A slider inside a menu: dragging gives immediate feedback, only release commits. */
export function MenuSlider({
  label,
  value,
  onChange,
  onCommit,
  disabled = false,
  min = 0,
  max = 1,
  step = 0.01,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  onCommit: (value: number) => void;
  disabled?: boolean;
  min?: number;
  max?: number;
  step?: number;
}) {
  const percent = Math.round(((value - min) / (max - min)) * 100);
  return (
    <div
      className={`menu-slider${disabled ? " disabled" : ""}`}
      // A menu arrow key would otherwise move the highlighted item instead of the thumb.
      onKeyDown={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div className="menu-slider-head">
        <span>{label}</span>
        <span className="menu-slider-value">{percent}%</span>
      </div>
      <BaseSlider.Root
        className="menu-slider-root"
        value={value}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        onValueChange={(next) => onChange(sliderNumber(next))}
        onValueCommitted={(next) => onCommit(sliderNumber(next))}
      >
        <BaseSlider.Control className="menu-slider-control">
          <BaseSlider.Track className="menu-slider-track">
            <BaseSlider.Indicator className="menu-slider-range" />
            <BaseSlider.Thumb className="menu-slider-thumb" aria-label={label} />
          </BaseSlider.Track>
        </BaseSlider.Control>
      </BaseSlider.Root>
    </div>
  );
}
