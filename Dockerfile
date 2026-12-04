FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY server ./server
ENV PORT=8787
EXPOSE 8787
CMD ["node", "server/relay-server.mjs"]
