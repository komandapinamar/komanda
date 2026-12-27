"use client";

import { useId, type ReactNode } from "react";
import {
  DndContext, KeyboardSensor, PointerSensor, closestCenter, pointerWithin,
  useSensor, useSensors, type CollisionDetection, type DragEndEvent,
} from "@dnd-kit/core";
import { sortableKeyboardCoordinates, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { RiDraggable } from "@remixicon/react";

type Kind = "category" | "item";

const collision: CollisionDetection = args => {
  const kind = args.active.data.current?.kind;
  const targets = args.droppableContainers.filter(target =>
    target.data.current?.kind === kind || (kind === "item" && args.pointerCoordinates));
  const scoped = { ...args, droppableContainers: targets };
  return args.pointerCoordinates ? pointerWithin(scoped) : closestCenter(scoped);
};

type Props = {
  children: ReactNode;
  onMove: (kind: Kind, from: string, to: string) => void;
  onTransfer: (item: string, category: string) => void;
};

export function CatalogOrdering({ children, onMove, onTransfer }: Props) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  function drop({ active, over }: DragEndEvent) {
    if (!over || over.id === active.id) return;
    const kind = active.data.current?.kind;
    if (kind === over.data.current?.kind) onMove(kind, String(active.id), String(over.id));
    else if (kind === "item") onTransfer(String(active.id), String(over.id));
  }

  return (
    <DndContext id={useId()} sensors={sensors} collisionDetection={collision} onDragEnd={drop}
      accessibility={{
        screenReaderInstructions: {
          draggable: "Presioná espacio, usá las flechas para mover, espacio para guardar o Escape para cancelar.",
        },
        announcements: {
          onDragStart: ({ active }) => `Moviendo ${active.data.current?.name}.`,
          onDragOver: ({ over }) => over ? `Sobre ${over.data.current?.name}.` : undefined,
          onDragEnd: ({ active, over }) => over && active.id !== over.id ? "Guardando orden." : "Sin cambios.",
          onDragCancel: () => "Movimiento cancelado.",
        },
      }}>
      {children}
    </DndContext>
  );
}

type EntryProps = {
  entry: { id: string; name: string };
  kind: Kind;
  readOnly: boolean;
  disabled: boolean;
  className: string;
  children: ReactNode;
};

export function SortableEntry({ entry, kind, readOnly, disabled, className, children }: EntryProps) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition,
    isDragging, isOver, active } = useSortable({
    id: entry.id, data: { kind, name: entry.name }, disabled: readOnly || disabled,
  });
  const isItem = kind === "item";
  const Tag = isItem ? "article" : "div";
  const transfer = isOver && !isItem && active?.data.current?.kind === "item";
  return (
    <Tag ref={setNodeRef} id={isItem ? `producto-${entry.id}` : undefined}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      data-sort-id={entry.id}
      onPointerDown={event => {
        if (event.pointerType !== "mouse" || (event.target as Element).closest("button, input, a")) return;
        listeners?.onPointerDown?.(event);
      }}
      onDragStart={event => event.preventDefault()}
      className={`relative ${className} ${isDragging ? "z-30 cursor-grabbing ring-2 ring-white shadow-xl" : ""} ${
        transfer ? "ring-2 ring-emerald-300" : ""
      } ${!readOnly && !disabled ? "cursor-grab" : ""}`}>
      {!readOnly && (
        <button type="button" ref={setActivatorNodeRef} {...attributes} {...listeners}
          aria-label={`Mover ${isItem ? "producto" : "categoría"} ${entry.name}`}
          title="Arrastrá para mover o usá espacio y las flechas"
          disabled={disabled}
          className={`grid shrink-0 touch-none cursor-grab place-items-center rounded-xl text-white/75 hover:bg-white/15 hover:text-white active:cursor-grabbing ${
            isItem ? "absolute top-2 left-2 z-10 size-11 bg-black/70 backdrop-blur" : "h-10 w-8 -ml-1"
          }`}>
          <RiDraggable size={21} aria-hidden="true" />
        </button>
      )}
      {children}
    </Tag>
  );
}
