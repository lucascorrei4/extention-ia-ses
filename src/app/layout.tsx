import './globals.css';
import React from 'react';

export const metadata = {
  title: 'Assistente de IA - SES',
  description: 'Assistente inteligente de página - SES',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="pt-BR">
      <body>
        {children}
      </body>
    </html>
  );
}
