FROM node:22-alpine
WORKDIR /app
COPY server/package.json ./package.json
RUN npm install --omit=dev
COPY server/src ./src
ENV NODE_ENV=production
ENV PORT=8787
ENV PAYNOTE_DB_PATH=/data/paynote.sqlite
EXPOSE 8787
VOLUME ["/data"]
CMD ["node", "--experimental-strip-types", "src/index.ts"]
