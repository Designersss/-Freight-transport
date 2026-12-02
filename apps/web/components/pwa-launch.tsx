import { type Locale, messages } from "@freight/i18n";
import { BrandLogo } from "@freight/ui";

export function PwaLaunch({ locale }: { locale: Locale }) {
  return (
    <div className="orvano-pwa-launch" role="status">
      <BrandLogo />
      <p>{messages[locale].workspace.pwaLoading}</p>
    </div>
  );
}
