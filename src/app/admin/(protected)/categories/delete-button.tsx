"use client";

type DeleteCategoryButtonProps = {
  categoryName: string;
  className: string;
};

export default function DeleteCategoryButton({
  categoryName,
  className,
}: DeleteCategoryButtonProps) {
  return (
    <button
      type="submit"
      className={className}
      onClick={(event) => {
        const confirmed = window.confirm(
          `確定要刪除分類「${categoryName}」嗎？刪除後無法復原。`,
        );
        if (!confirmed) {
          event.preventDefault();
        }
      }}
    >
      刪除
    </button>
  );
}
