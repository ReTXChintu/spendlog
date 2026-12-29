import { useCallback, useEffect, useState } from "react";
import { Icon } from "../components/Icon";
import { LoanModal } from "../components/LoanModal";
import { api } from "../lib/api";
import { formatMoneyShort } from "../lib/format";
import { Loan } from "../types";
import { EmiPage } from "./EmiPage";
import "../styles/investments.css";

/**
 * Loans & EMIs, one place for everything paid back a month at a time, as
 * the phone app has it: loans (a bank's personal loan, an employer
 * advance, money from a relative), then card EMIs.
 */
export function LoansPage() {
  const [loans, setLoans] = useState<Loan[] | null>(null);
  const [editing, setEditing] = useState<{ loan: Loan | null } | null>(null);

  const reload = useCallback(() => {
    api.get<Loan[]>("/loans").then(setLoans).catch(() => setLoans([]));
  }, []);
  useEffect(reload, [reload]);

  const active = (loans ?? []).filter((loan) => loan.status === "ACTIVE");
  const monthly = active.reduce((sum, loan) => sum + loan.monthlyAmountMinor, 0);
  const left = active.reduce((sum, loan) => sum + loan.remainingMinor, 0);

  return (
    <section className="screen inv-screen">
      <div className="screen-header">
        <div className="screen-heading">
          <h1 className="screen-title">Loans & EMIs</h1>
          <p className="screen-sub">Everything you pay back a month at a time</p>
        </div>
        <div className="screen-actions">
          <button className="btn btn-primary" onClick={() => setEditing({ loan: null })}>
            <Icon name="ic-plus" /> Add a loan
          </button>
        </div>
      </div>

      <div className="stack">
        <div className="card set-card">
          <div className="set-card-head">
            <div className="set-card-icon">
              <Icon name="ic-wallet" />
            </div>
            <div>
              <h4>Loans</h4>
              <p className="set-card-sub">
                {loans === null
                  ? "Loading…"
                  : active.length === 0
                    ? "None running"
                    : `${formatMoneyShort(monthly)} a month · ${formatMoneyShort(left)} left`}
              </p>
            </div>
          </div>

          <p className="desc">
            A bank's personal loan, an employer advance, money from a relative — anything with a fixed term and a monthly
            repayment. Mark a payment against one from the transaction it shows up as, or from here if it never produced a
            message to match.
          </p>

          {loans && loans.length > 0 && (
            <div className="item-list">
              {loans.map((loan) => (
                <button className="item-row" key={loan.id} onClick={() => setEditing({ loan })}>
                  <span className="icon-tile sm tile-neutral">
                    <Icon name="ic-wallet" />
                  </span>
                  <span className="item-row-main">
                    <span className="item-row-name">{loan.label}</span>
                    <span className="item-row-sub">
                      {loan.status !== "ACTIVE"
                        ? loan.status === "CLOSED"
                          ? "Closed"
                          : "Cancelled"
                        : `${formatMoneyShort(loan.monthlyAmountMinor)} a month · ${loan.paidCount} of ${loan.months} paid · ${formatMoneyShort(loan.remainingMinor)} left`}
                    </span>
                  </span>
                  <span className="item-row-action">Edit</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <EmiPage embedded />
      </div>

      {editing && (
        <LoanModal
          loan={editing.loan}
          onSaved={() => {
            setEditing(null);
            reload();
          }}
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  );
}
