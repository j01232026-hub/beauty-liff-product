import {
  formatAdminServicePrice,
  getAdminServiceStatus,
  type AdminServiceRow,
} from "@/lib/service-admin";
import styles from "./service-manager.module.css";

type ServiceRowProps = {
  service: AdminServiceRow;
  placeholderColor: string;
  href: string;
};

export default function ServiceRow({
  service,
  placeholderColor,
  href,
}: ServiceRowProps) {
  const status = getAdminServiceStatus(service);
  const initial = service.name.trim().slice(0, 1) || "服";

  return (
    // 原生連結：確保每次進入編輯頁都重新取得最新資料
    <a
      href={href}
      className={`${styles.serviceRow} ${
        service.is_active ? "" : styles.serviceRowDisabled
      }`}
    >
      <span
        className={styles.serviceThumb}
        style={service.image_url ? undefined : { background: placeholderColor }}
      >
        {service.image_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={service.image_url}
            alt=""
            loading="lazy"
            className={styles.serviceThumbImage}
          />
        ) : (
          <span className={styles.serviceInitial} aria-hidden="true">
            {initial}
          </span>
        )}
      </span>

      <span className={styles.serviceMain}>
        <span className={styles.serviceName}>{service.name}</span>
        <span className={styles.serviceMeta}>
          {formatAdminServicePrice(service)}・{service.duration_minutes} 分鐘
        </span>
      </span>

      <span className={styles.serviceRight}>
        <span className={styles.serviceTags}>
          <span
            className={`${styles.statusTag} ${
              status.tone === "inactive"
                ? styles.statusInactive
                : status.tone === "consult"
                  ? styles.statusConsult
                  : styles.statusBookable
            }`}
          >
            {status.label}
          </span>
          {status.showHidden && (
            <span className={styles.hiddenTag}>未顯示</span>
          )}
        </span>
        <span className={styles.rowChevron} aria-hidden="true">
          ›
        </span>
      </span>
    </a>
  );
}
