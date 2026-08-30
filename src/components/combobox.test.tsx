// @vitest-environment jsdom
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import Combobox from "./combobox";

const GROUPS = [
  {
    label: "Simple",
    options: [
      { label: "Club", value: "club" },
      { label: "Dagger", value: "dagger" },
    ],
  },
  { label: "Martial", options: [{ label: "Longsword", value: "longsword" }] },
];

function Harness(props: {
  onPick?: (v: string) => void;
  pickExactOnEnter?: boolean;
  pickedLabel?: string;
}) {
  const [text, setText] = useState("");
  return (
    <Combobox<string>
      value={text}
      placeholder="type here"
      groups={GROUPS}
      onType={setText}
      onPick={(value, label) => {
        setText(label);
        props.onPick?.(value);
      }}
      pickExactOnEnter={props.pickExactOnEnter}
      pickedLabel={props.pickedLabel}
    />
  );
}

describe("Combobox", () => {
  it("filters the grouped options as you type and picks on click", async () => {
    const onPick = vi.fn();
    render(<Harness onPick={onPick} />);
    const input = screen.getByPlaceholderText("type here");
    await userEvent.type(input, "da");
    expect(screen.getByText("Dagger")).toBeInTheDocument();
    expect(screen.queryByText("Longsword")).toBeNull();
    // The matching group's label shows; the empty group's doesn't.
    expect(screen.getByText("Simple")).toBeInTheDocument();
    expect(screen.queryByText("Martial")).toBeNull();

    await userEvent.click(screen.getByText("Dagger"));
    expect(onPick).toHaveBeenCalledWith("dagger");
    expect((input as HTMLInputElement).value).toBe("Dagger");
    expect(screen.queryByText("Club")).toBeNull(); // list closed
  });

  it("still accepts text that matches nothing", async () => {
    render(<Harness />);
    const input = screen.getByPlaceholderText("type here");
    await userEvent.type(input, "Homebrew Flail");
    expect((input as HTMLInputElement).value).toBe("Homebrew Flail");
    expect(screen.queryByRole("button")).toBeNull(); // no suggestions drawn
  });

  it("Enter picks an exact match and is consumed, unless already picked", async () => {
    const onPick = vi.fn();
    render(<Harness onPick={onPick} pickExactOnEnter />);
    const input = screen.getByPlaceholderText("type here");
    await userEvent.type(input, "club{Enter}");
    expect(onPick).toHaveBeenCalledWith("club");

    onPick.mockClear();
    render(<Harness onPick={onPick} pickExactOnEnter pickedLabel="Club" />);
    const second = screen.getAllByPlaceholderText("type here")[1];
    await userEvent.type(second, "Club{Enter}");
    expect(onPick).not.toHaveBeenCalled();
  });

  it("closes when the input loses focus", async () => {
    render(<Harness />);
    const input = screen.getByPlaceholderText("type here");
    await userEvent.type(input, "d");
    expect(screen.getByText("Dagger")).toBeInTheDocument();
    await userEvent.tab();
    expect(screen.queryByText("Dagger")).toBeNull();
  });
});
