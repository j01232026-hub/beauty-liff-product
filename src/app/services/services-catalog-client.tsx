"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import customerStyles from "./customer.module.css";
import styles from "./page.module.css";

export type CatalogPanelService = {
  id: string;
  name: string;
  imageUrl: string | null;
  placeholderColor: string;
  priceText: string;
  durationMinutes: number;
  consultFirst: boolean;
};

export type CatalogPanelGroup = {
  id: string;
  name: string;
  services: CatalogPanelService[];
};

export type CatalogRootCategory = {
  id: string;
  name: string;
  serviceCount: number;
  color: string;
  imageUrl: string | null;
  directServices: CatalogPanelService[];
  groups: CatalogPanelGroup[];
};

type PanelEntry = {
  categoryId: string;
  rowIndex: number;
  token: number;
};

const COLUMNS = 2;
const PANEL_CLOSE_REMOVE_MS = 250;
const PANEL_SCROLL_DELAY_MS = 260;

function PanelServiceList({
  services,
}: {
  services: CatalogPanelService[];
}) {
  return (
    <ul className={styles.panelServiceList}>
      {services.map((service) => (
        <li key={service.id} className={styles.panelServiceItem}>
          <a
            href={`/services/item/${service.id}`}
            className={styles.panelServiceRow}
          >
            <span
              className={customerStyles.serviceThumb}
              style={
                service.imageUrl
                  ? undefined
                  : { background: service.placeholderColor }
              }
            >
              {service.imageUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={service.imageUrl}
                  alt=""
                  loading="lazy"
                  className={customerStyles.serviceThumbImage}
                />
              ) : (
                <span
                  className={customerStyles.artworkPlaceholder}
                  aria-hidden="true"
                >
                  <span
                    className={`${customerStyles.artworkInitial} ${customerStyles.thumbInitial}`}
                  >
                    {service.name.trim().slice(0, 1) || "服"}
                  </span>
                </span>
              )}
            </span>
            <span className={customerStyles.serviceMain}>
              <span className={customerStyles.serviceNameLine}>
                <span className={customerStyles.serviceName}>
                  {service.name}
                </span>
                {service.consultFirst && (
                  <span className={customerStyles.tagConsult}>先諮詢</span>
                )}
              </span>
              <span className={customerStyles.serviceMeta}>
                {service.priceText} · {service.durationMinutes} 分鐘
              </span>
            </span>
            <span className={customerStyles.chevron} aria-hidden="true">
              ›
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}

function ExpansionPanel({
  category,
  closing,
  panelId,
}: {
  category: CatalogRootCategory;
  closing: boolean;
  panelId?: string;
}) {
  return (
    <div
      className={`${styles.expansionRow} ${
        closing ? styles.expansionClosing : styles.expansionOpening
      }`}
    >
      <div className={styles.expansionInner}>
        <section
          id={closing ? undefined : panelId}
          className={styles.panelCard}
          aria-label={`${category.name} 服務列表`}
        >
          <div className={styles.panelHeader}>
            <h2 className={`${styles.panelTitle} ${styles.serif}`}>
              {category.name}
            </h2>
            <span className={styles.panelTotal}>
              共 {category.serviceCount} 項
            </span>
          </div>

          {category.serviceCount === 0 ? (
            <p className={styles.panelEmpty}>此分類目前沒有可顯示的服務。</p>
          ) : (
            <div key={category.id} className={styles.panelBody}>
              {category.directServices.length > 0 && (
                <PanelServiceList services={category.directServices} />
              )}
              {category.groups.map((group) => (
                <section key={group.id} className={styles.panelGroup}>
                  <div className={styles.panelGroupHeader}>
                    <h3 className={`${styles.panelGroupTitle} ${styles.serif}`}>
                      {group.name}
                    </h3>
                    <span className={styles.panelGroupCount}>
                      {group.services.length} 項
                    </span>
                  </div>
                  <PanelServiceList services={group.services} />
                </section>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

export default function ServicesCatalog({
  categories,
}: {
  categories: CatalogRootCategory[];
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [openPanel, setOpenPanel] = useState<PanelEntry | null>(null);
  const [closingPanels, setClosingPanels] = useState<PanelEntry[]>([]);
  const tokenRef = useRef(0);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearCloseTimer = () => {
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const scheduleClosingRemoval = (token: number) => {
    clearCloseTimer();
    closeTimerRef.current = setTimeout(() => {
      setClosingPanels((list) => list.filter((item) => item.token !== token));
      closeTimerRef.current = null;
    }, PANEL_CLOSE_REMOVE_MS);
  };

  useEffect(() => {
    return () => clearCloseTimer();
  }, []);

  // 展開動畫與舊列表收起定位完成後，再看列表開頭是否已入鏡；
  // 收起時不主動捲動，避免畫面亂跳。
  useEffect(() => {
    if (!openPanel) return;
    const timer = setTimeout(() => {
      const target = document.getElementById(
        `category-panel-${openPanel.categoryId}`,
      );
      if (!target) return;
      const rect = target.getBoundingClientRect();
      const viewportHeight =
        window.innerHeight || document.documentElement.clientHeight;
      // 列表開頭已在畫面內就不打擾；只剩少量可見或在上方時才輕輕帶到列表開頭
      if (rect.top < 8 || rect.top > viewportHeight - 160) {
        window.scrollTo({
          top: window.scrollY + rect.top - 16,
          behavior: "smooth",
        });
      }
    }, PANEL_SCROLL_DELAY_MS);
    return () => clearTimeout(timer);
  }, [openPanel]);

  const handleToggle = (category: CatalogRootCategory, rowIndex: number) => {
    if (selectedId === category.id) {
      setSelectedId(null);
      clearCloseTimer();
      if (openPanel) {
        const closing = { ...openPanel };
        setClosingPanels([closing]);
        setOpenPanel(null);
        scheduleClosingRemoval(closing.token);
      }
      return;
    }

    setSelectedId(category.id);
    clearCloseTimer();

    if (!openPanel) {
      setClosingPanels((list) =>
        list.filter((item) => item.rowIndex !== rowIndex),
      );
      setOpenPanel({
        categoryId: category.id,
        rowIndex,
        token: ++tokenRef.current,
      });
      return;
    }

    if (openPanel.rowIndex === rowIndex) {
      setClosingPanels((list) =>
        list.filter((item) => item.rowIndex !== rowIndex),
      );
      setOpenPanel({
        ...openPanel,
        categoryId: category.id,
      });
      return;
    }

    const closing = { ...openPanel };
    setClosingPanels([closing]);
    scheduleClosingRemoval(closing.token);
    setOpenPanel({
      categoryId: category.id,
      rowIndex,
      token: ++tokenRef.current,
    });
  };

  const rows: CatalogRootCategory[][] = [];
  for (let index = 0; index < categories.length; index += COLUMNS) {
    rows.push(categories.slice(index, index + COLUMNS));
  }

  const categoryById = new Map(
    categories.map((category) => [category.id, category]),
  );

  return (
    <div className={styles.categoryGrid}>
      {rows.map((row, rowIndex) => {
        const closingForRow = closingPanels.filter(
          (item) => item.rowIndex === rowIndex,
        );
        const openForRow =
          openPanel && openPanel.rowIndex === rowIndex ? openPanel : null;

        return (
          <Fragment key={rowIndex}>
            {row.map((category) => {
              const selected = selectedId === category.id;
              const panelId = `category-panel-${category.id}`;
              return (
                <button
                  key={category.id}
                  type="button"
                  className={`${styles.categoryCard} ${
                    selected ? styles.categoryCardSelected : ""
                  }`}
                  aria-expanded={selected}
                  aria-controls={panelId}
                  onClick={() => handleToggle(category, rowIndex)}
                >
                  <div
                    className={styles.categoryMedia}
                    style={
                      category.imageUrl
                        ? undefined
                        : { background: category.color }
                    }
                  >
                    {category.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={category.imageUrl}
                        alt=""
                        loading="lazy"
                        className={styles.categoryImage}
                      />
                    ) : (
                      <div
                        className={styles.categoryPlaceholder}
                        aria-hidden="true"
                      >
                        <span className={styles.placeholderInitial}>
                          {category.name.trim().slice(0, 1) || "服"}
                        </span>
                      </div>
                    )}
                  </div>
                  <div className={styles.categoryBody}>
                    <span className={styles.categoryName}>{category.name}</span>
                    <span className={styles.categoryCount}>
                      {category.serviceCount} 項服務
                    </span>
                  </div>
                  {selected && (
                    <span className={styles.categoryCheck} aria-hidden="true">
                      <svg
                        viewBox="0 0 24 24"
                        width="16"
                        height="16"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.6"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <path d="M5 12.5l4.2 4.2L19 7" />
                      </svg>
                    </span>
                  )}
                </button>
              );
            })}

            {closingForRow.map((entry) => {
              const category = categoryById.get(entry.categoryId);
              if (!category) return null;
              return (
                <ExpansionPanel
                  key={`closing-${entry.token}`}
                  category={category}
                  closing
                />
              );
            })}

            {openForRow && (() => {
              const category = categoryById.get(openForRow.categoryId);
              if (!category) return null;
              return (
                <ExpansionPanel
                  key={`open-${openForRow.token}`}
                  category={category}
                  closing={false}
                  panelId={`category-panel-${category.id}`}
                />
              );
            })()}
          </Fragment>
        );
      })}
    </div>
  );
}
