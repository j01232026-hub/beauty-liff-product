import styles from "./page.module.css";

type CustomerAvatarProps = {
  avatarUrl?: string | null;
  alt?: string;
};

// 客人頭像：之後串接 LINE 登入可直接傳入 LINE 大頭貼網址，無值時顯示主題主色底＋白色人形圖示
export default function CustomerAvatar({
  avatarUrl,
  alt = "客人頭像",
}: CustomerAvatarProps) {
  return (
    <span className={styles.customerAvatar}>
      {avatarUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={avatarUrl}
          alt={alt}
          width={44}
          height={44}
          loading="eager"
          decoding="async"
          className={styles.customerAvatarPhoto}
        />
      ) : (
        <svg
          viewBox="0 0 24 24"
          width="22"
          height="22"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          focusable="false"
          className={styles.customerAvatarIcon}
        >
          <circle cx="12" cy="8.2" r="3.6" />
          <path d="M5.2 20.2c.8-3.4 3.4-5.4 6.8-5.4s6 2 6.8 5.4" />
        </svg>
      )}
    </span>
  );
}
