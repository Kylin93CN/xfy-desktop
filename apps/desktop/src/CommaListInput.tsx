import { useEffect, useState } from "react";

export const commaValues = (text: string) => [
  ...new Set(
    text
      .split(/[,，\n]/)
      .map((v) => v.trim())
      .filter(Boolean),
  ),
];

export default function CommaListInput({
  value,
  onChange,
  ...props
}: {
  value: string[];
  onChange: (value: string[]) => void;
  placeholder?: string;
  "aria-label"?: string;
}) {
  const [text, setText] = useState(value.join("，"));
  const signature = value.join("\n");
  useEffect(() => {
    setText((current) =>
      commaValues(current).join("\n") === signature
        ? current
        : value.join("，"),
    );
  }, [signature]);
  return (
    <input
      {...props}
      value={text}
      onChange={(event) => {
        setText(event.target.value);
        onChange(commaValues(event.target.value));
      }}
    />
  );
}
