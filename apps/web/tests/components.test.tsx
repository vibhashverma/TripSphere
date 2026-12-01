import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SearchForm } from '@/components/search-form';
import { Badge, ErrorBox, Pager } from '@/components/ui';
import { ApiError } from '@/lib/api';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, replace: vi.fn() }) }));

describe('SearchForm', () => {
  it('shows visible, accessible validation errors and does not navigate on bad input', () => {
    push.mockClear();
    render(<SearchForm initial={{ checkIn: '2000-01-01', checkOut: '2000-01-02' }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/past/i);
    expect(push).not.toHaveBeenCalled();
  });
  it('navigates with the search params when valid', () => {
    push.mockClear();
    render(<SearchForm initial={{ destination: 'Goa' }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(push).toHaveBeenCalledWith(expect.stringContaining('destination=Goa'));
  });
});

describe('ui primitives', () => {
  it('ErrorBox surfaces message, field details and request id, and never raw objects', () => {
    render(<ErrorBox error={new ApiError(400, 'bad_request', 'Validation failed', [{ field: 'title', message: 'Too short' }], 'req-123')} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Validation failed');
    expect(screen.getByText(/title: Too short/)).toBeInTheDocument();
    expect(screen.getByText(/req-123/)).toBeInTheDocument();
  });
  it('Badge humanises status', () => { render(<Badge status="partially_refunded" />); expect(screen.getByText('partially refunded')).toBeInTheDocument(); });
  it('Pager disables boundaries and hides for single page', () => {
    const { rerender, container } = render(<Pager page={1} pageSize={10} total={5} onPage={() => {}} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<Pager page={1} pageSize={10} total={25} onPage={() => {}} />);
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
    expect(screen.getByText('Page 1 of 3')).toBeInTheDocument();
  });
});
