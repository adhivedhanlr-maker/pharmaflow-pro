import { redirect } from "next/navigation";

export default function BooksIndexPage() {
    redirect("/app/accounting/books/day-book");
}
