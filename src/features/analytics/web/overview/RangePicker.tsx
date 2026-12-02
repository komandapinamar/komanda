import {
  Button,
  ListBox,
  ListBoxItem,
  Popover,
  Select,
  SelectValue,
} from "react-aria-components";
import { RiArrowDownSLine, RiCheckLine } from "@remixicon/react";
import { ranges } from "./shared";
import styles from "./RevenueCard.module.css";

export function RangePicker({
  value,
  disabled,
  onChange,
}: {
  value: number;
  disabled: boolean;
  onChange: (days: number) => void;
}) {
  return (
    <Select
      aria-label="Rango de facturación"
      selectedKey={value}
      onSelectionChange={(key) => {
        if (typeof key === "number" && key !== value) onChange(key);
      }}
      isDisabled={disabled}
      className="relative z-20"
    >
      <Button className={styles.rangeButton}>
        <SelectValue />
        <RiArrowDownSLine size={16} aria-hidden="true" />
      </Button>
      <Popover
        placement="bottom end"
        offset={5}
        className="z-50 min-w-[var(--trigger-width)] rounded-2xl bg-[#ffe0d6] p-1.5 text-[#38201d] shadow-lg"
      >
        <ListBox className="outline-none">
          {ranges.map(({ days, label }) => (
            <ListBoxItem
              key={days}
              id={days}
              textValue={label}
              className="flex cursor-pointer items-center justify-between gap-3 rounded-xl px-3 py-2 text-sm outline-none data-[focused]:bg-[#ffc1ae] data-[selected]:font-semibold"
            >
              {({ isSelected }) => (
                <>
                  {label}
                  {isSelected && <RiCheckLine size={15} />}
                </>
              )}
            </ListBoxItem>
          ))}
        </ListBox>
      </Popover>
    </Select>
  );
}
