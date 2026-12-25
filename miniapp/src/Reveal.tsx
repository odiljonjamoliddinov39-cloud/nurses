import { useT } from "./i18n";

/** A paragraph question under self-check: think it through, then compare with the model answer. */
export default function Reveal() {
  const t = useT();
  return (
    <div className="card reveal">
      <div className="shapes" aria-hidden="true"><i /><i /><i /><i /></div>
      <p>{t("reveal_hint")}</p>
    </div>
  );
}
