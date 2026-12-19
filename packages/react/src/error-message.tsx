export function ErrorMessage({ text }: { text: string }) {
  return (
    <p role="alert" className="linie-error">
      {text}
    </p>
  );
}
