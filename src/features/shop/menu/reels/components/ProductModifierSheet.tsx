"use client";

import Image from "next/image";
import {
  useState,
  useMemo,
  useCallback,
  useEffect,
  useRef,
  type MouseEvent,
} from "react";
import type {
  MenuItem,
  ProductModifierGroup,
  ProductModifierOption,
} from "@/types/types";
import { RiAddLine, RiCheckLine, RiCloseLine } from "@remixicon/react";
import styles from "../Reels.module.css";
import { formatReelPrice } from "./ReelOverlay";

export interface ProductModifierSheetProps {
  item: MenuItem;
  isOpen?: boolean;
  onConfirm: (configuredItem: MenuItem) => void;
  onClose: () => void;
}

function groupMinSelect(group: ProductModifierGroup) {
  return group.minSelect ?? (group.required ? 1 : 0);
}

function groupMaxSelect(group: ProductModifierGroup) {
  return group.maxSelect ?? (group.required ? 1 : group.options.length);
}

function optionPrice(option: ProductModifierOption) {
  return option.priceDelta ? `+$${formatReelPrice(option.priceDelta)}` : "Incluido";
}

const EXIT_DURATION_MS = 240;

export default function ProductModifierSheet({
  item,
  isOpen = true,
  onConfirm,
  onClose,
}: ProductModifierSheetProps) {
  const groups: ProductModifierGroup[] = useMemo(
    () => item.modifierGroups ?? [],
    [item.modifierGroups],
  );

  const initialSelections = useMemo(() => {
    const map: Record<string, string[]> = {};
    for (const group of groups) {
      if (
        groupMinSelect(group) > 0 &&
        groupMaxSelect(group) === 1 &&
        group.options.length > 0
      ) {
        map[group.id] = [group.options[0].id];
      } else {
        map[group.id] = [];
      }
    }
    return map;
  }, [groups]);

  const [selectedOptions, setSelectedOptions] =
    useState<Record<string, string[]>>(initialSelections);
  const [isClosing, setIsClosing] = useState(false);

  const triggerAnimatedClose = useCallback(() => {
    if (typeof window === "undefined") {
      onClose();
      return;
    }
    setIsClosing(true);
    window.setTimeout(() => {
      onClose();
    }, EXIT_DURATION_MS);
  }, [onClose]);

  const dialog = useRef<HTMLDialogElement>(null);
  const swipeStart = useRef<number | null>(null);
  useEffect(() => {
    const element = dialog.current;
    if (!element || !isOpen) return;
    element.showModal();
    return () => element.close();
  }, [isOpen, groups.length]);

  const handleToggleOption = useCallback(
    (
      group: ProductModifierGroup,
      optionId: string,
      isSingleSelect: boolean = true,
    ) => {
      const groupId = group.id;
      const maxSelect = groupMaxSelect(group);
      setSelectedOptions((prev) => {
        const current = prev[groupId] ?? [];
        if (isSingleSelect) {
          if (groupMinSelect(group) === 0 && current.includes(optionId)) {
            return { ...prev, [groupId]: [] };
          }
          return { ...prev, [groupId]: [optionId] };
        }
        if (current.includes(optionId)) {
          return {
            ...prev,
            [groupId]: current.filter((id) => id !== optionId),
          };
        }
        if (current.length >= maxSelect) {
          return prev;
        }
        return {
          ...prev,
          [groupId]: [...current, optionId],
        };
      });
    },
    [],
  );

  const isValid = useMemo(() => {
    return groups.every((group) => {
      const selections = selectedOptions[group.id] ?? [];
      return (
        selections.length >= groupMinSelect(group) &&
        selections.length <= groupMaxSelect(group)
      );
    });
  }, [groups, selectedOptions]);

  const calculatedPrice = groups.reduce(
    (price, group) => group.options.reduce((total, option) =>
      selectedOptions[group.id]?.includes(option.id) ? total + (option.priceDelta ?? 0) : total, price),
    item.price,
  );

  const handleConfirm = useCallback(() => {
    if (!isValid) return;

    const selectedOptionIds: string[] = [];
    const selectedOptionNames: string[] = [];
    const selectedOptionDetails: ProductModifierOption[] = [];
    for (const group of groups) {
      const selections = selectedOptions[group.id] ?? [];
      for (const optId of selections) {
        const opt = group.options.find((o) => o.id === optId);
        if (opt) {
          selectedOptionIds.push(opt.id);
          selectedOptionNames.push(opt.name);
          selectedOptionDetails.push(opt);
        }
      }
    }

    const optionsNote = selectedOptionNames.join(", ");
    const configuredItem: MenuItem = {
      ...item,
      price: calculatedPrice,
      basePrice: item.basePrice ?? item.price,
      description: optionsNote
        ? `${item.description ? `${item.description} • ` : ""}[${optionsNote}]`
        : item.description,
      selectedOptionIds,
      selectedOptionSummary: optionsNote || null,
      selectedOptions: selectedOptionDetails,
    };

    if (typeof window !== "undefined") {
      setIsClosing(true);
    }
    onConfirm(configuredItem);
  }, [calculatedPrice, groups, isValid, item, onConfirm, selectedOptions]);

  if (!isOpen || groups.length === 0) return null;

  return (
    <dialog
      ref={dialog}
      data-testid="product-modifier-overlay"
      aria-labelledby="modifier-sheet-title"
      onCancel={event => { event.preventDefault(); triggerAnimatedClose(); }}
      className={`${styles.modifierOverlay} fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none items-center justify-center bg-black/60 backdrop-blur-md open:flex backdrop:bg-transparent motion-safe:transition-opacity ${isClosing ? "opacity-0" : ""}`}
      onClick={triggerAnimatedClose}
    >
      <div
        data-testid="product-modifier-sheet"
        className={`${styles.modifierSheet} flex w-full max-w-md flex-col overflow-hidden rounded-[28px] border-t border-white/15 bg-[#161822] text-[#f4f3f1] shadow-2xl motion-safe:transition-transform ${isClosing ? "translate-y-4" : ""}`}
        onClick={(event: MouseEvent) => event.stopPropagation()}
      >
        <header
          className={`${styles.modifierHeader} flex shrink-0 touch-pan-x items-center justify-between gap-3 pb-3`}
          onTouchStart={event => { swipeStart.current = event.touches.length === 1 ? event.touches[0].clientY : null; }}
          onTouchCancel={() => { swipeStart.current = null; }}
          onTouchEnd={event => {
            const start = swipeStart.current;
            swipeStart.current = null;
            if (start !== null && event.changedTouches[0].clientY - start > 56) triggerAnimatedClose();
          }}
        >
          <h2 id="modifier-sheet-title" data-testid="modifier-sheet-title"
            className="line-clamp-2 text-xl leading-tight font-extrabold tracking-tight">
            {item.name}
          </h2>
          <button type="button" data-testid="modifier-sheet-close-btn" aria-label="Cerrar opciones"
            onClick={triggerAnimatedClose}
            className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-full bg-current/5 hover:bg-current/10">
            <RiCloseLine size={22} />
          </button>
        </header>

        <div
          data-testid="modifier-groups"
          className="min-h-0 space-y-6 overflow-y-auto overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {groups.map(group => {
            const current = selectedOptions[group.id] ?? [];
            const min = groupMinSelect(group);
            const max = groupMaxSelect(group);
            const visual = group.options.some(option => option.imageUrl);
            const hint = min === 0
              ? max === group.options.length ? "Opcional" : `Hasta ${max}`
              : min === max ? `Elegí ${min}` : `Elegí de ${min} a ${max}`;
            return (
              <section key={group.id} data-testid={`modifier-group-${group.id}`}
                aria-labelledby={`group-${group.id}`}>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h3 id={`group-${group.id}`} className="text-lg font-bold tracking-tight">{group.name}</h3>
                  <span className="shrink-0 text-sm text-slate-300">{hint}</span>
                </div>
                <div data-testid="modifier-options-group"
                  className="flex flex-col divide-y divide-current/15">
                  {group.options.map(option => {
                    const selected = current.includes(option.id);
                    const disabled = max !== 1 && !selected && current.length >= max;
                    return (
                      <button key={option.id} type="button" aria-pressed={selected}
                        disabled={disabled} data-testid={`modifier-option-${option.id}`}
                        data-selected={String(selected)}
                        onClick={() => handleToggleOption(group, option.id, max === 1)}
                        className={`flex min-h-14 w-full cursor-pointer items-center gap-2.5 py-3 text-left transition-colors hover:bg-current/5 focus-visible:outline-2 focus-visible:-outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50 ${visual ? styles.photoRow : ""}`}>
                        {option.imageUrl && (
                          <Image src={option.imageUrl} alt="" width={88} height={88} unoptimized
                            className="shrink-0 rounded-full object-cover shadow-sm" />
                        )}
                        <span className="min-w-0 flex-1">
                          <span className="block text-base leading-tight font-semibold tracking-tight">
                            {option.name}
                          </span>
                          {option.description && <span className="mt-1 block text-sm leading-snug text-slate-300">{option.description}</span>}
                        </span>
                        <span className="max-w-[32%] text-sm font-semibold tabular-nums">{optionPrice(option)}</span>
                        <span aria-hidden="true"
                          className={`grid size-7 shrink-0 place-items-center rounded-full border ${selected ? "border-white bg-white text-[#141416]" : "border-white/30"}`}>
                          {selected ? <RiCheckLine size={18} /> : <RiAddLine size={18} />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
        <footer className={`${styles.modifierFooter} shrink-0 pt-4`}>
          <button type="button" data-testid="modifier-confirm-btn" disabled={!isValid || isClosing}
            onClick={handleConfirm}
            className="flex min-h-[52px] w-full cursor-pointer items-center justify-between gap-2 rounded-full bg-[#ff4d2d] px-5 text-base font-bold text-[#141416] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45">
            <span>Agregar al pedido</span>
            <span aria-live="polite" className="shrink-0 text-lg font-extrabold tracking-tight tabular-nums">${formatReelPrice(calculatedPrice)}</span>
          </button>
        </footer>
      </div>
    </dialog>
  );
}
