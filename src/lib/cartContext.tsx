import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';

export interface CartItem {
  productId: string;
  slug: string;
  name: string;
  priceVnd: number;
  quantity: number;
  customerInputRequired: boolean;
  customerInputLabel: string;
  customerInputPlaceholder: string;
  customerInputValue: string;
}

interface CartContextValue {
  items: CartItem[];
  totalCount: number;
  totalVnd: number;
  addItem: (item: CartItem) => void;
  updateQuantity: (productId: string, quantity: number) => void;
  updateInput: (productId: string, value: string) => void;
  removeItem: (productId: string) => void;
  clearCart: () => void;
}

const STORAGE_KEY = 'tiemdigital_v2_cart';

const CartContext = createContext<CartContextValue>({
  items: [],
  totalCount: 0,
  totalVnd: 0,
  addItem: () => {},
  updateQuantity: () => {},
  updateInput: () => {},
  removeItem: () => {},
  clearCart: () => {},
});

function loadInitialCart(): CartItem[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<CartItem[]>(() => loadInitialCart());

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    } catch {
      // Ignore storage quota errors.
    }
  }, [items]);

  const addItem = useCallback((incoming: CartItem) => {
    setItems((prev) => {
      const idx = prev.findIndex((i) => i.productId === incoming.productId);
      if (idx === -1) return [...prev, incoming];
      const next = [...prev];
      next[idx] = {
        ...next[idx],
        quantity: Math.min(50, next[idx].quantity + incoming.quantity),
        customerInputValue: incoming.customerInputValue || next[idx].customerInputValue,
      };
      return next;
    });
  }, []);

  const updateQuantity = useCallback((productId: string, quantity: number) => {
    setItems((prev) =>
      prev.map((item) =>
        item.productId === productId
          ? { ...item, quantity: Math.min(50, Math.max(1, quantity)) }
          : item,
      ),
    );
  }, []);

  const updateInput = useCallback((productId: string, value: string) => {
    setItems((prev) =>
      prev.map((item) => (item.productId === productId ? { ...item, customerInputValue: value } : item)),
    );
  }, []);

  const removeItem = useCallback((productId: string) => {
    setItems((prev) => prev.filter((item) => item.productId !== productId));
  }, []);

  const clearCart = useCallback(() => setItems([]), []);

  const totalCount = items.reduce((sum, i) => sum + i.quantity, 0);
  const totalVnd = items.reduce((sum, i) => sum + i.priceVnd * i.quantity, 0);

  return (
    <CartContext.Provider
      value={{ items, totalCount, totalVnd, addItem, updateQuantity, updateInput, removeItem, clearCart }}
    >
      {children}
    </CartContext.Provider>
  );
}

export function useCart() {
  return useContext(CartContext);
}
